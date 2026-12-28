/** A repeated free claim sends the licenses added since, and never a revoked one. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { grantFreeProductAccess } from '@/lib/services/free-product-access';
import { runAuthMailRetries } from '@/lib/auth/magic-link/retry';
import { emitFreeAccessLead } from '@/lib/services/free-access-events';
import { WebhookService } from '@/lib/services/webhook-service';
import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
import { searchMessages } from '../../helpers/mailpit';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true, hasRateLimitSlot: async () => true, checkRateLimitForIdentifier: async () => true, getRateLimitIdentifier: async () => 'ip:203.0.113.7' }));
useSupabaseBuyerEmails();
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }); } }));
vi.mock('@/lib/services/free-product-access', async original => {
  const real = await original<typeof import('@/lib/services/free-product-access')>();
  return { ...real, grantFreeProductAccess: vi.fn(real.grantFreeProductAccess) };
});
const { GET } = await import('@/app/[locale]/auth/product-access/route');

const db = createAdminClient();
const users: string[] = [], products: string[] = [];
let seller = '';
const account = async () => {
  const user = (await db.auth.admin.createUser({ email: `repeat-${randomUUID()}@example.com`, email_confirm: true })).data.user!;
  users.push(user.id);
  return { id: user.id, email: user.email! };
};
beforeAll(async () => {
  seller = (await account()).id;
  await storeSellerKey(db, { sellerId: seller, ...generateSellerKeypair(), custody: 'managed' });
});
afterAll(async () => {
  await db.from('issued_licenses').delete().in('product_id', products);
  await db.from('bundle_items').delete().in('bundle_product_id', products);
  await db.from('products').delete().in('id', products);
  for (const id of users) await db.auth.admin.deleteUser(id);
});

async function product(values: { is_bundle?: boolean; issue_license_on_purchase?: boolean } = {}) {
  const id = randomUUID(); products.push(id);
  const slug = `repeat-${id}`;
  await db.from('products').insert({ id, name: slug, slug, price: 0, currency: 'PLN', is_active: true, seller_id: seller, issue_license_on_purchase: true, ...values }).throwOnError();
  return { id, slug };
}
const include = (bundle: { id: string }, component: { id: string }, display_order: number) =>
  db.from('bundle_items').insert({ bundle_product_id: bundle.id, component_product_id: component.id, display_order }).throwOnError();
const claim = async (item: { id: string; slug: string }, user: { id: string; email: string }) =>
  expect(await grantFreeProductAccess(db, db, { product: item, user, locale: 'en' })).toMatchObject({ accessGranted: true });
const licenses = async (email: string) => (await db.from('issued_licenses').select('id,product_id,order_id,license_key,revoked_at').eq('email', email).throwOnError()).data;
/** Delivers what the mailer's send interval parked, then counts the buyer's mails. */
const mails = async (email: string) => {
  for (let attempt = 0; attempt < 30; attempt++) {
    const parked = await db.from('auth_mail_retries').update({ next_attempt_at: new Date(0).toISOString() }).eq('email', email).select('id').throwOnError();
    if (!parked.data.length) return (await searchMessages(email)).length;
    await new Promise(resolve => setTimeout(resolve, 500));
    await runAuthMailRetries(db);
  }
  throw new Error('Own mail still queued');
};
const mailText = async (email: string) => {
  const found = await searchMessages(email);
  return Promise.all(found.map(async m => (await (await fetch(`${process.env.MAILPIT_URL}/api/v1/message/${m.ID}`)).json()).HTML as string));
};

describe('repeated free claim', () => {
  it('issues and mails only the license of a component added after the first claim', async () => {
    const bundle = await product({ is_bundle: true }), first = await product();
    await include(bundle, first, 0);
    const buyer = await account();
    await claim(bundle, buyer);
    expect(await licenses(buyer.email)).toHaveLength(2);
    expect(await mails(buyer.email)).toBe(1);
    await claim(bundle, buyer);
    expect(await mails(buyer.email)).toBe(1);

    const added = await product();
    await include(bundle, added, 1);
    await claim(bundle, buyer);
    const issued = await licenses(buyer.email);
    expect(issued).toHaveLength(3);
    expect(await mails(buyer.email)).toBe(2);
    const key = issued.find(l => l.product_id === added.id)!.license_key;
    const [latest] = await mailText(buyer.email);
    expect(latest).toContain(key);
    for (const old of issued.filter(l => l.product_id !== added.id)) expect(latest).not.toContain(old.license_key);
    await claim(bundle, buyer);
    expect(await mails(buyer.email)).toBe(2);
    expect(await licenses(buyer.email)).toHaveLength(3);
  });

  it.each(['single product', 'bundle'])('never sends a revoked license again (%s)', async kind => {
    const item = await product({ is_bundle: kind === 'bundle' });
    if (kind === 'bundle') await include(item, await product(), 0);
    const buyer = await account();
    await claim(item, buyer);
    const issued = await licenses(buyer.email);
    await db.from('issued_licenses').update({ revoked_at: new Date().toISOString(), revocation_reason: 'manual' }).eq('email', buyer.email).throwOnError();
    const trigger = vi.spyOn(WebhookService, 'trigger').mockResolvedValue(undefined as never);
    try {
      // A lead form confirmed again, and a second claim from the product page.
      expect(await emitFreeAccessLead(db, { product: item, user: buyer, locale: 'en' }, { data: { leadId: randomUUID() }, sendMail: true })).toBe(true);
      await claim(item, buyer);
      const sent = JSON.stringify(trigger.mock.calls.map(call => call[1]));
      for (const license of issued) expect(sent).not.toContain(license.license_key);
    } finally { trigger.mockRestore(); }
    expect(await mails(buyer.email)).toBe(1);
    expect(await licenses(buyer.email)).toHaveLength(issued.length);
  });

  it('gives an added component a license only while its access runs', async () => {
    const bundle = await product({ is_bundle: true }), first = await product(), ended = await product();
    await include(bundle, first, 0);
    const buyer = await account();
    await claim(bundle, buyer);
    await db.from('user_product_access').insert({ user_id: buyer.id, product_id: ended.id,
      access_granted_at: '2024-12-01T00:00:00Z', access_expires_at: '2025-01-01T00:00:00Z' }).throwOnError();
    await include(bundle, ended, 1);
    await claim(bundle, buyer);
    expect((await licenses(buyer.email)).map(l => l.product_id)).not.toContain(ended.id);
    expect(await mails(buyer.email)).toBe(1);
  });

  it.each(['the bundle is no longer free', 'the shop is under maintenance'])('sends nothing when the claim is refused: %s', async refusal => {
    const bundle = await product({ is_bundle: true }), first = await product(), own = await product();
    await include(bundle, first, 0);
    const buyer = await account();
    await claim(bundle, buyer);
    await claim(own, buyer);
    await db.from('issued_licenses').delete().eq('product_id', own.id).eq('email', buyer.email);
    await include(bundle, own, 1);
    const before = await mails(buyer.email);
    // The repeat claim's answer: false for a bundle that costs money now, 55000 under maintenance.
    const answer = refusal.startsWith('the bundle') ? { data: false, error: null } : { data: null, error: { code: '55000', message: 'maintenance' } };
    const refusing = new Proxy(db, { get(target, key) {
      if (key === 'rpc') return (name: string, args: object) => name === 'grant_free_for_user' ? Promise.resolve(answer) : target.rpc(name as never, args as never);
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    expect(await grantFreeProductAccess(db, refusing, { product: bundle, user: buyer, locale: 'en' })).toMatchObject({ accessGranted: true, alreadyHadAccess: true });
    expect((await licenses(buyer.email)).map(l => l.product_id)).not.toContain(own.id);
    expect(await mails(buyer.email)).toBe(before);
  });
});

describe('the link from the product page form, for a buyer who holds the product', () => {
  async function signIn(user: { id: string; email: string }) {
    await db.auth.admin.updateUserById(user.id, { password: 'test-password-123' });
    const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    await client.auth.signInWithPassword({ email: user.email, password: 'test-password-123' });
    session.client = client;
  }
  const open = async (item: { slug: string }, query = `&free_grant=${randomUUID()}`) =>
    (await GET(new Request(`http://localhost/en/auth/product-access?product=${item.slug}${query}`)).catch(e => e)).url as string;
  const held = async (user: { id: string; email: string }) => ({
    access: (await db.from('user_product_access').select('product_id,access_expires_at').eq('user_id', user.id).order('product_id').throwOnError()).data,
    licenses: (await licenses(user.email)).length, mails: await mails(user.email),
  });

  it('gives an added component with one mail of its key only, once', async () => {
    const bundle = await product({ is_bundle: true }), first = await product(), second = await product();
    await include(bundle, first, 0);
    await include(bundle, second, 1);
    const buyer = await account();
    await claim(bundle, buyer);
    await mails(buyer.email);
    const added = await product();
    await include(bundle, added, 2);
    await signIn(buyer);
    expect(await open(bundle)).toBe(`/en/p/${bundle.slug}`);
    const after = await held(buyer);
    expect(after.access.map(a => a.product_id)).toContain(added.id);
    expect(after).toMatchObject({ licenses: 4, mails: 2 });
    const issued = await licenses(buyer.email), [latest] = await mailText(buyer.email);
    for (const l of issued) expect(latest.includes(l.license_key)).toBe(l.product_id === added.id);
    await open(bundle);
    expect(await held(buyer)).toEqual(after);
  });

  it.each(['single product', 'bundle'])('changes nothing for an unchanged %s with a limited term', async kind => {
    const item = await product({ is_bundle: kind === 'bundle' });
    await db.from('products').update({ auto_grant_duration_days: 30 }).eq('id', item.id).throwOnError();
    if (kind === 'bundle') await include(item, await product(), 0);
    const buyer = await account();
    await claim(item, buyer);
    const before = await held(buyer);
    await signIn(buyer);
    expect(await open(item)).toBe(`/en/p/${item.slug}`);
    expect(await held(buyer)).toEqual(before);
  });

  it('keeps the redirect when the claim fails, and claims nothing without a request or off sale', async () => {
    const item = await product(), buyer = await account();
    await claim(item, buyer);
    await signIn(buyer);
    const service = vi.mocked(grantFreeProductAccess);
    service.mockClear().mockRejectedValueOnce(new Error('down'));
    expect(await open(item)).toBe(`/en/p/${item.slug}`);
    expect(service).toHaveBeenCalledTimes(1);
    await open(item, '');
    for (const off of [{ is_active: false }, { is_active: false, archived_at: new Date().toISOString() }]) {
      await db.from('products').update(off).eq('id', item.id).throwOnError();
      await open(item);
    }
    expect(service).toHaveBeenCalledTimes(1);
  });
});
