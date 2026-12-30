/**
 * DB TEST: the logo is saved with its audit entry in one transaction, served at the address the mail
 * templates use, and the shop name reaches every mail.
 * REQUIRES: local Supabase with its Mailpit.
 */
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { GET } from '@/app/auth-email-logo.png/route';
import { deliverMagicLink } from '@/lib/auth/magic-link/deliver';
import { getMessage, waitForEmail } from '../../helpers/mailpit';
import { keepShopBranding, logoDb, png } from '../../helpers/shop-logo';

const anon = createClient(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_ANON_KEY ?? '');
const request = (headers?: Record<string, string>) => new Request('http://shop.test/auth-email-logo.png', { headers });
const picture = png(256, 256, [10, 200, 10, 255]);
const hash = createHash('sha256').update(picture).digest('hex');
let adminId = '';
let restore: () => Promise<void>;

/** A customer of the shop with a session of their own. */
async function signedIn() {
  const email = `logo-customer-${randomUUID()}@example.com`;
  const password = randomUUID();
  const created = await logoDb.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const client = createClient(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_ANON_KEY ?? '', { auth: { persistSession: false } });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { client, email, id: created.data.user.id };
}
const save = (bytes: Buffer | null, by = adminId) =>
  logoDb.rpc('set_shop_logo', { p_png_base64: bytes?.toString('base64') ?? null, p_performed_by: by });
const shop = async () => (await logoDb.from('shop_config').select('id, shop_name, logo_url').single()).data!;
const rename = async (shopName: string) => {
  const { error } = await logoDb.from('shop_config').update({ shop_name: shopName }).eq('id', (await shop()).id);
  if (error) throw error;
};
const entries = async () => (await logoDb.from('audit_log').select('table_name, operation, new_values').eq('performed_by', adminId).order('performed_at')).data;

beforeAll(async () => {
  const { data, error } = await logoDb.auth.admin.createUser({ email: `logo-${randomUUID()}@example.com`, email_confirm: true });
  if (error || !data.user) throw error ?? new Error('user missing');
  adminId = data.user.id;
});
afterAll(async () => { await logoDb.auth.admin.deleteUser(adminId); });
beforeEach(async () => {
  restore = await keepShopBranding();
  await logoDb.from('audit_log').delete().eq('performed_by', adminId);
  expect((await save(null)).error).toBeNull();
  await logoDb.from('audit_log').delete().eq('performed_by', adminId);
});
afterEach(async () => { vi.restoreAllMocks(); await restore(); await logoDb.from('audit_log').delete().eq('performed_by', adminId); });

describe('saving the logo', () => {
  it('stores the file, points the shop at it and writes the audit entry without the file', async () => {
    expect((await save(picture)).error).toBeNull();
    expect((await shop()).logo_url).toBe(`/auth-email-logo.png?v=${hash.slice(0, 16)}`);
    expect(await entries()).toEqual([{ table_name: 'shop_logo', operation: 'UPDATE', new_values: { hash, bytes: picture.length } }]);
  });
  it('removes the file and the address, with an entry', async () => {
    await save(picture);
    expect((await save(null)).error).toBeNull();
    expect((await shop()).logo_url).toBeNull();
    expect((await logoDb.from('shop_logo').select('hash')).data).toEqual([]);
    expect((await entries())!.at(-1)).toEqual({ table_name: 'shop_logo', operation: 'DELETE', new_values: null });
  });
  it('saves nothing when the audit entry is refused', async () => {
    expect((await save(picture, randomUUID())).error).not.toBeNull();
    expect((await shop()).logo_url).toBeNull();
    expect((await logoDb.from('shop_logo').select('hash')).data).toEqual([]);
  });
  it('is closed to everyone but the service role', async () => {
    const customer = await signedIn();
    for (const client of [anon, customer.client]) {
      expect((await client.rpc('set_shop_logo', { p_png_base64: picture.toString('base64'), p_performed_by: adminId })).error?.code).toBe('42501');
      expect((await client.from('shop_logo').select('hash')).error?.code).toBe('42501');
    }
    await logoDb.auth.admin.deleteUser(customer.id);
  });
});

describe('/auth-email-logo.png', () => {
  it('serves the uploaded file with a short public cache and answers 304 to its tag', async () => {
    await save(picture);
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(picture);
    const again = await GET(request({ 'if-none-match': response.headers.get('etag')! }));
    expect(again.status).toBe(304);
  });
  it.each(['Łąka', 'Kursy Ani', '★★★'])('draws a 256 × 256 picture for a shop without a logo (%s), without the network', async name => {
    await rename(name);
    const real = global.fetch;
    const outside: string[] = [];
    vi.spyOn(global, 'fetch').mockImplementation((input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('http') && !url.startsWith(process.env.SUPABASE_URL!)) outside.push(url);
      return real(input, init);
    });
    const response = await GET(request());
    const body = Buffer.from(await response.arrayBuffer());
    expect(response.status).toBe(200);
    expect([body.readUInt32BE(16), body.readUInt32BE(20)]).toEqual([256, 256]);
    expect(response.headers.get('etag')).toBeTruthy();
    expect(outside).toEqual([]);
  });
  it('answers 503 and asks not to be remembered when the database fails', async () => {
    const url = process.env.SUPABASE_URL!;
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error(`${url} down`));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('shop name in the mail', () => {
  const link = 'http://localhost:3000/auth/callback';
  const read = async (email: string) => {
    const found = await waitForEmail(email);
    const mail = await getMessage(found.ID);
    return { subject: mail.Subject, html: mail.HTML };
  };
  it.each([true, false])('is in the header, title, text and footer (buyer mails %s)', async buyerMails => {
    await rename('Kursy Ani');
    await logoDb.from('shop_config').update({ supabase_buyer_emails: buyerMails }).eq('id', (await shop()).id);
    const email = `logo-mail-${randomUUID()}@example.com`;
    expect(await deliverMagicLink({ email, redirectTo: `${link}?redirect_to=%2Fpl%2Fmy-products`, shouldCreateUser: true })).toEqual({ ok: true });
    const { html } = await read(email);
    expect(html).toContain('<title>Potwierdź swój email - Kursy Ani</title>');
    expect(html).toMatch(/<h1[^>]*>Kursy Ani<\/h1>/);
    expect(html).toContain('/auth-email-logo.png');
    expect(html).toContain('automatycznie przez sklep Kursy Ani.');
    expect(html).not.toContain('Sellf.');
    const user = (await logoDb.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email)!;
    expect(user.user_metadata.shop_name ?? null).toBeNull();
    await logoDb.auth.admin.deleteUser(user.id);
  });
  it('falls back to the shop address in a mail Sellf did not prepare', async () => {
    const email = `logo-reset-${randomUUID()}@example.com`;
    const created = await logoDb.auth.admin.createUser({ email, email_confirm: true, user_metadata: { shop_name: 'Someone else' } });
    expect((await anon.auth.resetPasswordForEmail(email)).error).toBeNull();
    const { subject, html } = await read(email);
    expect(subject).toBe('Zresetuj hasło / Reset your password');
    expect(html).toMatch(/<h1[^>]*>http:\/\/localhost:3000<\/h1>/);
    expect(html).not.toContain('Someone else');
    await logoDb.auth.admin.deleteUser(created.data.user!.id);
  });
  it('shows the shop address, not the account\'s own text, when a customer changes the address', async () => {
    const customer = await signedIn();
    const next = `logo-changed-${randomUUID()}@example.com`;
    const text = `Your account is blocked ${randomUUID()} https://elsewhere.example`;
    expect((await customer.client.auth.updateUser({ email: next, data: { shop_name: text } })).error).toBeNull();
    for (const address of [customer.email, next]) {
      const { subject, html } = await read(address);
      expect(subject).toBe('Potwierdź zmianę email / Confirm your email change');
      expect(html).not.toContain('Your account is blocked');
      expect(html).toMatch(/<h1[^>]*>http:\/\/localhost:3000<\/h1>/);
    }
    await logoDb.auth.admin.deleteUser(customer.id);
  });
});
