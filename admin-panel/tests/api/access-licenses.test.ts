/** Access API choices preserve separately issued licenses. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useSupabaseBuyerEmails } from '../helpers/buyer-email-setting';
import { parseLicenseClaims } from '@/lib/license-keys/format';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { API_URL, supabaseAdmin } from './setup';
useSupabaseBuyerEmails();
const db = supabaseAdmin();
let seller: string, adminId: string, buyer: string, buyerEmail: string, key: string, narrow: string;
const product = randomUUID(), second = randomUUID(), plain = randomUUID(), missing = randomUUID();
const keyIds: string[] = [];
async function makeKey(scopes: string[]) {
  const value = `sf_test_${randomBytes(32).toString('hex')}`;
  const saved = await db.from('api_keys').insert({ name: 'access-license-test', key_prefix: value.slice(0, 12), key_hash: createHash('sha256').update(value).digest('hex'), admin_user_id: adminId, scopes, rate_limit_per_minute: 1000 }).select('id').single();
  expect(saved.error).toBeNull(); keyIds.push(saved.data!.id); return value;
}
function call(method: string, value = key, body?: unknown, query = '') {
  return fetch(`${API_URL}/api/v1/users/${buyer}/access${query}`, { method, headers: { 'X-API-Key': value, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
beforeAll(async () => {
  const owner = await db.auth.admin.createUser({ email: `access-api-owner-${randomUUID()}@example.com`, email_confirm: true });
  expect(owner.error).toBeNull(); seller = owner.data.user!.id;
  const admin = await db.from('admin_users').insert({ user_id: seller }).select('id').single();
  expect(admin.error).toBeNull(); adminId = admin.data!.id;
  await storeSellerKey(db, { sellerId: seller, ...generateSellerKeypair(), custody: 'managed' });
  expect((await db.from('products').insert([
    { id: product, name: 'Access API license', slug: product, price: 10, currency: 'PLN', seller_id: seller, is_active: true, issue_license_on_purchase: true, license_tier: 'pro' },
    { id: second, name: 'Access API second license', slug: second, price: 10, currency: 'PLN', seller_id: seller, is_active: true, issue_license_on_purchase: true, license_tier: 'pro' },
    { id: plain, name: 'Access API plain', slug: plain, price: 10, currency: 'PLN', seller_id: seller, is_active: true, issue_license_on_purchase: false },
    { id: missing, name: 'Access API unconfigured', slug: missing, price: 10, currency: 'PLN', is_active: true, issue_license_on_purchase: true },
  ])).error).toBeNull();
  key = await makeKey(['users:write', 'licenses:write']); narrow = await makeKey(['users:write']);
});
// A fresh buyer per test: Supabase Auth sends at most one email per user per minute, and every license grant mails the buyer.
beforeEach(async () => {
  buyerEmail = `access-api-buyer-${randomUUID()}@example.com`;
  const customer = await db.auth.admin.createUser({ email: buyerEmail, email_confirm: true });
  expect(customer.error).toBeNull(); buyer = customer.data.user!.id;
});
afterEach(async () => {
  await db.from('auth_mail_retries').delete().eq('email', buyerEmail);
  await db.from('issued_licenses').delete().in('product_id', [product, second, plain, missing]);
  await db.from('user_product_access').delete().eq('user_id', buyer);
  await db.auth.admin.deleteUser(buyer);
});
afterAll(async () => {
  await db.from('api_keys').delete().in('id', keyIds);
  await db.from('issued_licenses').delete().in('product_id', [product, second, plain, missing]);
  await db.from('user_product_access').delete().in('product_id', [product, second, plain, missing]);
  await db.from('products').delete().in('id', [product, second, plain, missing]);
  if (seller) { await db.from('seller_license_keys').delete().eq('seller_id', seller); await db.from('admin_users').delete().eq('user_id', seller); await db.auth.admin.deleteUser(seller); }
});
describe('access license API', () => {
  it('issues by default, retries the same grant and revokes its license @J197', async () => {
    const grant = await call('POST', key, { product_id: product });
    expect(grant.status).toBe(201);
    const { data } = await grant.json();
    expect(data.license).toMatchObject({ status: 'issued', email_sent: true });
    const retry = await call('POST', key, { product_id: product });
    expect(retry.status).toBe(201);
    expect((await retry.json()).data.license.id).toBe(data.license.id);
    expect((await call('DELETE', key, undefined, `?product_id=${product}`)).status).toBe(204);
    expect((await db.from('issued_licenses').select('revoked_at').eq('id', data.license.id).single()).data?.revoked_at).toBeTruthy();
  });
  it('gives access and an explicit warning to a key without license scope', async () => {
    const grant = await call('POST', narrow, { product_id: product });
    expect(grant.status).toBe(201);
    const { data } = await grant.json();
    expect(data.license).toBeNull(); expect(data.license_warning).toContain('licenses:write');
    const removed = await call('DELETE', narrow, undefined, `/${data.id}`);
    expect(removed.status).toBe(204);
    const licensed = await call('POST', key, { product_id: product });
    expect(licensed.status).toBe(201);
    const licensedData = (await licensed.json()).data;
    const retained = await call('DELETE', narrow, undefined, `/${licensedData.id}`);
    expect(retained.status).toBe(200);
    expect((await retained.json()).data.license_warning).toContain('licenses:write');
    expect((await db.from('issued_licenses').select('revoked_at').eq('id', licensedData.license.id).single()).data?.revoked_at).toBeNull();
  });
  it('respects issuance and revocation opt-outs', async () => {
    const opted = await call('POST', key, { product_id: product, issue_license: false });
    expect(opted.status).toBe(201); expect((await opted.json()).data.license).toBeNull();
    await call('DELETE', key, undefined, `?product_id=${product}`);
    const grant = await call('POST', key, { product_id: product });
    expect(grant.status).toBe(201); const { data } = await grant.json();
    expect((await call('DELETE', key, undefined, `/${data.id}?revoke_license=false`)).status).toBe(204);
    expect((await db.from('issued_licenses').select('revoked_at').eq('id', data.license.id).single()).data?.revoked_at).toBeNull();
  });
  it('does not issue for a plain product and rejects invalid options', async () => {
    expect((await call('POST', key, { product_id: plain, issue_license: 'false' })).status).toBe(400);
    const grant = await call('POST', key, { product_id: plain });
    expect(grant.status).toBe(201); expect((await grant.json()).data.license).toBeNull();
    expect((await call('DELETE', key, undefined, `?product_id=${plain}&revoke_license=no`)).status).toBe(400);
    await call('DELETE', key, undefined, `?product_id=${plain}`);
  });
  it('validates and forwards the product-required license domain', async () => {
    expect((await db.from('products').update({ custom_checkout_fields: [{ id: '_sellf_license_domain', type: 'domain', label: { en: 'Domain', pl: 'Domena' }, required: true, max_length: 253 }] }).eq('id', product)).error).toBeNull();
    try {
      const invalid = await call('POST', key, { product_id: product });
      expect(invalid.status).toBe(400);
      expect((await invalid.json()).fieldErrors._sellf_license_domain).toBe('required');
      const valid = await call('POST', key, { product_id: product, license: { domain: 'client.example' } });
      expect(valid.status).toBe(201);
      const data = (await valid.json()).data;
      const stored = await db.from('issued_licenses').select('license_key').eq('id', data.license.id).single();
      expect(parseLicenseClaims(stored.data!.license_key)?.domain).toBe('client.example');
      await call('DELETE', key, undefined, `?product_id=${product}`);
    } finally {
      await db.from('products').update({ custom_checkout_fields: [] }).eq('id', product);
    }
  });
  it('grants a second licensed product within a minute and reports its mail as pending @J197', async () => {
    expect((await call('POST', key, { product_id: product })).status).toBe(201);
    const grant = await call('POST', key, { product_id: second });
    expect(grant.status).toBe(201);
    const { data } = await grant.json();
    expect(data.license).toMatchObject({ status: 'issued', email_sent: false, email_pending: true });
    expect((await db.from('issued_licenses').select('id').eq('id', data.license.id).single()).error).toBeNull();
    expect((await db.from('auth_mail_retries').select('kind').eq('email', buyerEmail)).data).toEqual([{ kind: 'license' }]);
  });
  it('re-grants access after its license was revoked by hand: new end, new license, the revocation stays @J22', async () => {
    const first = await call('POST', key, { product_id: product, access_duration_days: 7 });
    expect(first.status).toBe(201);
    const firstLicense = (await first.json()).data.license.id as string;
    expect((await db.rpc('revoke_issued_licenses', { p_license_ids: [firstLicense], p_actor: seller, p_reason: 'manual' })).error).toBeNull();

    const again = await call('POST', key, { product_id: product, access_duration_days: 30 });
    expect(again.status).toBe(201);
    const { data } = await again.json();
    expect(data.license.id).not.toBe(firstLicense);
    expect(Date.parse(data.expires_at)).toBeGreaterThan(Date.now() + 29 * 86400_000);
    const licenses = await db.from('issued_licenses').select('id,order_id,revoked_at,revocation_reason,expires_at,license_key').eq('access_grant_id', data.id).order('issued_at');
    expect(licenses.data).toHaveLength(2);
    expect(licenses.data![0]).toMatchObject({ id: firstLicense, revocation_reason: 'manual' });
    expect(licenses.data![0].revoked_at).toBeTruthy();
    const current = licenses.data![1];
    expect(current.revoked_at).toBeNull();
    // A new order identity: the revocation list keeps the old key revoked without touching the new one.
    expect(current.order_id).not.toBe(licenses.data![0].order_id);
    expect(parseLicenseClaims(current.license_key)?.exp).toBe(Math.floor(Date.parse(data.expires_at) / 1000));

    // Revoking the access revokes the license it carries now.
    expect((await call('DELETE', key, undefined, `/${data.id}`)).status).toBe(204);
    expect((await db.from('issued_licenses').select('revoked_at').eq('id', current.id).single()).data?.revoked_at).toBeTruthy();
  });
  it('extends the grant license together with the access and announces the new key @J20', async () => {
    const grant = await call('POST', key, { product_id: product, access_duration_days: 7 });
    expect(grant.status).toBe(201);
    const { data } = await grant.json();
    const before = (await db.from('issued_licenses').select('license_key,expires_at,order_id').eq('id', data.license.id).single()).data!;
    expect(Date.parse(before.expires_at!)).toBe(Math.floor(Date.parse(data.expires_at) / 1000) * 1000);

    const extended = await call('PATCH', key, { extend_days: 3 }, `/${data.id}`);
    expect(extended.status).toBe(200);
    const accessEnd = (await db.from('user_product_access').select('access_expires_at').eq('id', data.id).single()).data!.access_expires_at!;
    expect(Date.parse(accessEnd)).toBe(Date.parse(data.expires_at) + 3 * 86400_000);
    const after = (await db.from('issued_licenses').select('license_key,expires_at,order_id,revoked_at').eq('id', data.license.id).single()).data!;
    expect(after.revoked_at).toBeNull();
    expect(after.order_id).toBe(before.order_id);
    expect(Date.parse(after.expires_at!)).toBe(Math.floor(Date.parse(accessEnd) / 1000) * 1000);
    const claims = parseLicenseClaims(after.license_key)!;
    expect(claims.exp).toBe(Math.floor(Date.parse(accessEnd) / 1000));
    expect(claims).toMatchObject({ order: before.order_id, iat: parseLicenseClaims(before.license_key)!.iat });
    const events = await db.from('business_events').select('payload').eq('event_type', 'license.updated').filter('payload->licenseRow->>id', 'eq', data.license.id);
    expect(events.data).toHaveLength(1);
  });
  it('shortens the grant license with the access: the old key is revoked and a new key ends with the access @J20', async () => {
    const grant = await call('POST', key, { product_id: product, access_duration_days: 30 });
    expect(grant.status).toBe(201);
    const { data } = await grant.json();
    const before = (await db.from('issued_licenses').select('order_id,license_key').eq('id', data.license.id).single()).data!;

    const shortened = await call('PATCH', key, { access_duration_days: 5 }, `/${data.id}`);
    expect(shortened.status).toBe(200);
    const accessEnd = (await db.from('user_product_access').select('access_expires_at').eq('id', data.id).single()).data!.access_expires_at!;
    const rows = (await db.from('issued_licenses').select('id,order_id,license_key,expires_at,revoked_at,revocation_reason').eq('access_grant_id', data.id).order('issued_at')).data!;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: data.license.id, order_id: before.order_id, license_key: before.license_key, revocation_reason: 'manual' });
    expect(rows[0].revoked_at).toBeTruthy();
    const current = rows[1];
    expect(current).toMatchObject({ order_id: `${before.order_id}.1`, revoked_at: null });
    expect(Date.parse(current.expires_at!)).toBe(Math.floor(Date.parse(accessEnd) / 1000) * 1000);
    expect(parseLicenseClaims(current.license_key)).toMatchObject({ order: current.order_id, exp: Math.floor(Date.parse(accessEnd) / 1000), iat: parseLicenseClaims(before.license_key)!.iat });

    // The old key is on the revocation list; the new one is not.
    const hash = (order: string) => createHash('sha256').update(order).digest('hex');
    const listed = async (order: string) => ((await db.rpc('seller_revoked_orders', { seller, hash_prefix: hash(order).slice(0, 4) })).data ?? [])
      .some((row: { order_hash: string }) => row.order_hash === hash(order));
    expect(await listed(before.order_id)).toBe(true);
    expect(await listed(current.order_id)).toBe(false);
    const events = async (type: string, id: string) => (await db.from('business_events').select('id').eq('event_type', type).filter('payload->licenseRow->>id', 'eq', id)).data;
    expect(await events('license.revoked', data.license.id)).toHaveLength(1);
    expect(await events('license.issued', current.id)).toHaveLength(1);
    expect(await events('license.updated', data.license.id)).toHaveLength(0);
  });
  it('settles two simultaneous end changes of one licensed grant quickly: both end in step with one active license @J20', async () => {
    const grant = await call('POST', key, { product_id: product, access_duration_days: 30 });
    expect(grant.status).toBe(201);
    const { data } = await grant.json();
    const started = Date.now();
    const [shorter, longer] = await Promise.all([
      call('PATCH', key, { access_duration_days: 5 }, `/${data.id}`),
      call('PATCH', key, { access_duration_days: 60 }, `/${data.id}`),
    ]);
    expect(Date.now() - started).toBeLessThan(5000);
    // Each request either applies on the current state or is refused with a readable conflict.
    for (const answer of [shorter, longer]) expect([200, 409]).toContain(answer.status);
    expect([shorter.status, longer.status]).toContain(200);
    for (const answer of [shorter, longer]) if (answer.status === 409) expect((await answer.json()).error.code).toBe('CONFLICT');
    const accessEnd = (await db.from('user_product_access').select('access_expires_at').eq('id', data.id).single()).data!.access_expires_at!;
    const active = (await db.from('issued_licenses').select('license_key,expires_at').eq('access_grant_id', data.id).is('revoked_at', null)).data!;
    expect(active).toHaveLength(1);
    expect(parseLicenseClaims(active[0].license_key)?.exp).toBe(Math.floor(Date.parse(accessEnd) / 1000));
  });
  it('refuses to change the end of a licensed grant without an active signing key and keeps the access @J20', async () => {
    const grant = await call('POST', key, { product_id: product, access_duration_days: 7 });
    expect(grant.status).toBe(201);
    const { data } = await grant.json();
    const before = (await db.from('user_product_access').select('access_expires_at').eq('id', data.id).single()).data!.access_expires_at;
    expect((await db.from('seller_license_keys').update({ is_active: false }).eq('seller_id', seller)).error).toBeNull();
    try {
      const extended = await call('PATCH', key, { extend_days: 3 }, `/${data.id}`);
      expect(extended.status).toBe(409);
      expect((await extended.json()).error).toMatchObject({ code: 'LICENSE_SIGNING_KEY_MISSING', message: expect.stringContaining('signing key') });
    } finally {
      expect((await db.from('seller_license_keys').update({ is_active: true }).eq('seller_id', seller)).error).toBeNull();
    }
    expect((await db.from('user_product_access').select('access_expires_at').eq('id', data.id).single()).data!.access_expires_at).toBe(before);
    expect((await db.from('issued_licenses').select('revoked_at').eq('id', data.license.id).single()).data!.revoked_at).toBeNull();
  });
  it('reports issuance failure instead of a successful grant and allows retry', async () => {
    const grant = await call('POST', key, { product_id: missing });
    expect(grant.status).toBe(409);
    expect((await grant.json()).error.code).toBe('LICENSE_ISSUANCE_FAILED');
    await call('DELETE', key, undefined, `?product_id=${missing}`);
  });
});
