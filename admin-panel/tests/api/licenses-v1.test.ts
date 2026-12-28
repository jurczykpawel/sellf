import { useSupabaseBuyerEmails } from '../helpers/buyer-email-setting';
useSupabaseBuyerEmails();
/** Integrator issues, lists and revokes licenses with a scoped API key; the buyer gets the key by mail. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { verifySellfLicense } from '@/lib/license-keys/sdk';
import { API_URL, supabaseAdmin } from './setup';
import { MAILPIT_URL as MAILPIT } from '../helpers/mailpit';

const db = supabaseAdmin();
let seller: string, adminRow: string, product: string, kid: string;
const keys: Record<string, string> = {};
const keyIds: string[] = [];

async function apiKey(scopes: string[]): Promise<string> {
  const plaintext = `sf_test_${randomBytes(32).toString('hex')}`;
  const { data, error } = await db.from('api_keys').insert({
    name: `w133-${scopes.join('+')}`, key_prefix: plaintext.slice(0, 12), key_hash: createHash('sha256').update(plaintext).digest('hex'),
    admin_user_id: adminRow, scopes, rate_limit_per_minute: 1000, is_active: true,
  }).select('id').single();
  expect(error).toBeNull();
  keyIds.push(data!.id);
  return plaintext;
}
function call(key: string, path: string, init: RequestInit = {}) {
  return fetch(`${API_URL}/api/v1/licenses${path}`, { ...init, headers: { 'X-API-Key': key, 'Content-Type': 'application/json' } });
}
async function mailsTo(email: string): Promise<string[]> {
  const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
  return Promise.all((list.messages ?? []).map(async (m: { ID: string }) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()).HTML as string));
}
async function waitForMail(email: string): Promise<string[]> {
  for (let i = 0; i < 20; i++) {
    const mails = await mailsTo(email);
    if (mails.length) return mails;
    await new Promise(r => setTimeout(r, 500));
  }
  return [];
}

beforeAll(async () => {
  const user = await db.auth.admin.createUser({ email: `w133-seller-${randomUUID()}@example.com`, email_confirm: true });
  expect(user.error).toBeNull();
  seller = user.data.user!.id;
  const admin = await db.from('admin_users').insert({ user_id: seller }).select('id').single();
  expect(admin.error).toBeNull();
  adminRow = admin.data!.id;
  const pair = generateSellerKeypair();
  kid = pair.kid;
  await storeSellerKey(db, { sellerId: seller, ...pair, custody: 'managed' });
  product = randomUUID();
  expect((await db.from('products').insert({
    id: product, name: 'W133 Plugin', slug: `w133-plugin-${product}`, price: 10, currency: 'PLN',
    seller_id: seller, issue_license_on_purchase: true, license_tier: 'pro', license_duration_days: 365,
  })).error).toBeNull();
  keys.read = await apiKey(['licenses:read', 'users:read']);
  keys.write = await apiKey(['licenses:read', 'licenses:write']);
  keys.none = await apiKey(['products:read']);
});
afterAll(async () => {
  await db.from('api_keys').delete().in('id', keyIds);
  await db.from('issued_licenses').delete().eq('product_id', product);
  await db.from('products').delete().eq('id', product);
  await db.from('seller_license_keys').delete().eq('kid', kid);
  await db.from('admin_users').delete().eq('id', adminRow);
  await db.from('audit_log').delete().eq('performed_by', seller);
  await db.auth.admin.deleteUser(seller);
});

describe('licenses API v1', () => {
  it('issues a verifiable license, mails the buyer the key and announces license.issued @J197', async () => {
    const email = `w133-buyer-${randomUUID()}@example.com`;
    const created = await call(keys.write, '', { method: 'POST', body: JSON.stringify({ productId: product, email }) });
    expect(created.status).toBe(201);
    const { data } = await created.json();
    expect(data).toMatchObject({ productId: product, email, issuanceSource: 'api', status: 'active' });
    const jwks = await (await fetch(`${API_URL}/api/licenses/jwks?seller=${seller}`)).json();
    const verified = verifySellfLicense(data.token, { keys: jwks.keys });
    expect(verified.valid && verified.claims.email === email && verified.claims.tier === 'pro').toBe(true);

    const mails = await waitForMail(email);
    expect(mails.some(html => html.includes(data.token) && html.includes('W133 Plugin') && !html.includes(`/p/w133-plugin-${product}`))).toBe(true);
    const buyer = (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(u => u.email === email);
    expect(JSON.stringify(buyer?.user_metadata ?? {})).not.toContain(data.token);

    const event = await db.from('business_events').select('event_type,payload').eq('product_id', product).eq('event_type', 'license.issued');
    expect(event.data?.some(e => (e.payload as { licenseRow: { id: string } }).licenseRow.id === data.id)).toBe(true);
    expect(JSON.stringify(event.data)).not.toContain(data.token);
  });

  it('skips the buyer mail on request and lists, reads and revokes through the same API', async () => {
    const email = `w133-quiet-${randomUUID()}@example.com`;
    const created = await call(keys.write, '', { method: 'POST', body: JSON.stringify({ productId: product, email, sendEmail: false }) });
    expect(created.status).toBe(201);
    const { data } = await created.json();
    await new Promise(r => setTimeout(r, 1500));
    expect(await mailsTo(email)).toEqual([]);

    const list = await (await call(keys.read, `?email=${encodeURIComponent(email)}&product_id=${product}`)).json();
    expect(list.data.map((l: { id: string }) => l.id)).toEqual([data.id]);
    expect(list.data[0].token).toBeUndefined();
    const one = await (await call(keys.read, `/${data.id}`)).json();
    expect(one.data).toMatchObject({ id: data.id, token: data.token, status: 'active' });

    expect((await call(keys.read, `/${data.id}`, { method: 'DELETE' })).status).toBe(403);
    const revoked = await call(keys.write, `/${data.id}`, { method: 'DELETE' });
    expect(revoked.status).toBe(200);
    expect((await (await call(keys.read, `/${data.id}`)).json()).data.status).toBe('revoked');
    const events = await db.from('business_events').select('payload').eq('product_id', product).eq('event_type', 'license.revoked');
    expect(events.data?.some(e => (e.payload as { licenseRow: { id: string } }).licenseRow.id === data.id)).toBe(true);
  });

  it('revoking one license of an order revokes all of them, with events, audit and the CRL entry (#137)', async () => {
    const addon = randomUUID(), order = `w481_order_${randomUUID()}`, ids = [randomUUID(), randomUUID()];
    expect((await db.from('products').insert({ id: addon, name: 'W481 Addon', slug: `w481-addon-${addon}`, price: 5, currency: 'PLN', seller_id: seller, issue_license_on_purchase: true, license_tier: 'pro' })).error).toBeNull();
    try {
      const row = (id: string, productId: string) => ({ id, seller_id: seller, original_seller_id: seller, product_id: productId, email: 'w481-buyer@example.com', order_id: order, kid, license_key: `e30.${id}`, expires_at: new Date(Date.now() + 86400_000).toISOString() });
      expect((await db.from('issued_licenses').insert([row(ids[0], product), row(ids[1], addon)])).error).toBeNull();

      const revoked = await call(keys.write, `/${ids[1]}`, { method: 'DELETE' });
      expect(revoked.status).toBe(200);
      expect(((await revoked.json()).data.revokedLicenses as string[]).sort()).toEqual([...ids].sort());
      const after = await db.from('issued_licenses').select('id,revoked_at,revocation_reason').in('id', ids);
      expect(after.data?.every(l => l.revoked_at && l.revocation_reason === 'manual')).toBe(true);
      const events = await db.from('business_events').select('payload').in('product_id', [product, addon]).eq('event_type', 'license.revoked');
      const eventIds = (events.data ?? []).map(e => (e.payload as { licenseRow: { id: string } }).licenseRow.id);
      expect(ids.every(id => eventIds.includes(id))).toBe(true);
      const audit = await db.from('audit_log').select('new_values').eq('performed_by', seller).eq('table_name', 'issued_licenses');
      expect((audit.data ?? []).map(a => (a.new_values as { license_id: string }).license_id).sort()).toEqual(expect.arrayContaining([...ids].sort()));
      const hash = createHash('sha256').update(order).digest('hex');
      const crl = await (await fetch(`${API_URL}/api/licenses/revoked?seller=${seller}&prefix=${hash.slice(0, 4)}`)).json();
      expect(JSON.stringify(crl)).toContain(hash);
      expect((await (await call(keys.read, `/${ids[0]}`)).json()).data.status).toBe('revoked');
    } finally {
      await db.from('issued_licenses').delete().in('id', ids);
      await db.from('products').delete().eq('id', addon);
    }
  });

  it('enforces scopes and validates input', async () => {
    expect((await call(keys.none, '')).status).toBe(403);
    expect((await call(keys.read, '', { method: 'POST', body: JSON.stringify({ productId: product, email: 'x@example.com' }) })).status).toBe(403);
    expect((await call(keys.write, '', { method: 'POST', body: JSON.stringify({ productId: product, email: 'not-an-email' }) })).status).toBe(400);
    expect((await call(keys.write, '', { method: 'POST', body: JSON.stringify({ productId: randomUUID(), email: 'x@example.com' }) })).status).toBe(409);
    expect((await call(keys.read, '/not-a-uuid')).status).toBe(400);
    expect((await call(keys.read, `/${randomUUID()}`)).status).toBe(404);
  });
});
