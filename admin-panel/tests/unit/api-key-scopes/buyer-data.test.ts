/** Buyer data needs a buyer-data scope (users:read or payments:read). @see src/lib/api/api-keys.ts */
import { call, cleanup, db, makeAdmin, makeKey, makeOrder, makeProduct, session, sql, tag } from './shop';
import { beforeAll, describe, expect, it } from 'vitest';
import { GET as listCoupons, POST as createCoupon } from '@/app/api/v1/coupons/route';
import { GET as getCoupon, PATCH as patchCoupon } from '@/app/api/v1/coupons/[id]/route';
import { GET as couponStats } from '@/app/api/v1/coupons/[id]/stats/route';
import { POST as createBatch } from '@/app/api/v1/imports/route';
import { GET as getBatch } from '@/app/api/v1/imports/[id]/route';
import { POST as postItems } from '@/app/api/v1/imports/[id]/items/route';
import { DELETE as removeCocreator, GET as getCocreator, PUT as putCocreator } from '@/app/api/v1/products/[id]/cocreator/route';

const NARROW = ['coupons:write', 'imports:read', 'products:read'];
let admin: Awaited<ReturnType<typeof makeAdmin>>;
let narrow: string;
let full: string;
const readers: Record<string, string | null> = { 'full key': '', 'key with payments:read': '', 'key with users:read': '', 'administrator session': null };
const buyer = `anna-${tag()}@example.com`;
let oto: string, plain: string, order: string, product: string, batch: string;
const plainName = `plain ${tag()}`;

beforeAll(async () => {
  admin = await makeAdmin();
  narrow = (await makeKey(admin.adminId, NARROW)).key;
  full = (await makeKey(admin.adminId, ['coupons:write', 'imports:write', 'products:write', 'payments:write', 'users:read'])).key;
  readers['full key'] = full;
  readers['key with payments:read'] = (await makeKey(admin.adminId, [...NARROW, 'payments:read'])).key;
  readers['key with users:read'] = (await makeKey(admin.adminId, [...NARROW, 'users:read'])).key;
  const client = await db();
  product = (await makeProduct()).id;
  order = (await makeOrder(product, { customer_email: buyer })).id;
  const coupons = await client.from('coupons').insert([
    { code: `OTO-${tag()}`.toUpperCase(), name: `OTO upsell: ${buyer}`, discount_type: 'percentage', discount_value: 10, is_oto_coupon: true, allowed_emails: [buyer], source_transaction_id: order },
    { code: `PLAIN-${tag()}`.toUpperCase(), name: plainName, is_oto_coupon: false, discount_type: 'percentage', discount_value: 10, allowed_emails: [buyer] },
  ]).select('id, is_oto_coupon');
  if (coupons.error) throw coupons.error;
  oto = coupons.data.find(row => row.is_oto_coupon)!.id;
  plain = coupons.data.find(row => !row.is_oto_coupon)!.id;
  cleanup(async () => { await client.from('coupon_redemptions').delete().eq('coupon_id', oto); await client.from('coupons').delete().in('id', [oto, plain]); });
  const redeemed = await client.from('coupon_redemptions').insert({ coupon_id: oto, customer_email: buyer, discount_amount: 2, transaction_id: order });
  if (redeemed.error) throw redeemed.error;

  // An imported account that has signed in blocks the revert and is named by its e-mail.
  const imported = `imported-${tag()}@example.com`;
  batch = (await call(createBatch, full, { method: 'POST', body: { source_system: `scopes${tag()}` } })).body.data.id;
  await call(postItems, full, { method: 'POST', id: batch, body: { items: [{ kind: 'customer', ref: 'c1', email: imported }] } });
  sql(`UPDATE auth.users SET last_sign_in_at = now() WHERE email = '${imported}';`);

  if (sql('SELECT count(*) FROM public.affiliate_programs') === '0') {
    sql(`INSERT INTO public.affiliate_programs(terms_version, terms) VALUES ('scopes', '{"en":"t","pl":"t"}');`);
    cleanup(() => sql(`DELETE FROM public.affiliate_programs WHERE terms_version = 'scopes';`));
  }
  const share = await call(putCocreator, full, { method: 'PUT', id: product, body: { email: admin.email, rule: { percentage_bps: 100 } } });
  if (share.status !== 200) throw new Error(JSON.stringify(share.body));
}, 60_000);

const stats = async (key: string | null) => (await call(couponStats, key, { id: oto })).body.data;
const listed = async (key: string | null, query: string) => (await call(listCoupons, key, { path: `coupons?${query}` })).body.data as Array<{ id: string; name: string | null }>;
const hidden = { name: null, allowed_emails: null, source_transaction_id: null };
const shown = () => ({ name: `OTO upsell: ${buyer}`, allowed_emails: [buyer], source_transaction_id: order });

describe('a key without a buyer-data scope', () => {
  it('coupon statistics keep the numbers and leave out who bought', async () => {
    const data = await stats(narrow);
    expect(data.summary).toMatchObject({ total_redemptions: 1, unique_users: 1 });
    expect(data.recent_redemptions[0]).toMatchObject({ discount_amount: 2, customer_email: null, transaction_id: null });
  });
  it('coupon list, detail and update leave out the buyer of a one-time-offer coupon', async () => {
    expect((await listed(narrow, 'type=oto&limit=100')).find(row => row.id === oto)).toMatchObject(hidden);
    expect((await call(getCoupon, narrow, { id: oto })).body.data).toMatchObject(hidden);
    expect((await call(patchCoupon, narrow, { method: 'PATCH', id: oto, body: { is_active: true } })).body.data).toMatchObject(hidden);
  });
  it('the seller\'s own coupons are answered in full, also on create', async () => {
    expect((await call(getCoupon, narrow, { id: plain })).body.data).toMatchObject({ name: plainName, allowed_emails: [buyer] });
    const created = await call(createCoupon, narrow, { method: 'POST', body: { code: `NEW-${tag()}`, name: 'mine', discount_type: 'percentage', discount_value: 5, allowed_emails: [buyer] } });
    expect(created.body.data).toMatchObject({ name: 'mine', allowed_emails: [buyer] });
    await (await db()).from('coupons').delete().eq('id', created.body.data.id);
  });
  it('coupon search by name looks only at the seller\'s own coupons', async () => {
    expect(await listed(narrow, `search=${encodeURIComponent(buyer)}`)).toEqual([]);
    expect((await listed(narrow, `search=${encodeURIComponent(plainName)}`)).map(row => row.id)).toEqual([plain]);
    const code = (await call(getCoupon, narrow, { id: oto })).body.data.code;
    expect((await listed(narrow, `search=${code}`)).map(row => row.id)).toEqual([oto]);
  });
  it('sorting coupons by name covers only the seller\'s own coupons', async () => {
    const rows = await listed(narrow, 'sort=name&limit=100') as Array<{ id: string; is_oto_coupon?: boolean }>;
    expect(rows.filter(row => row.is_oto_coupon)).toEqual([]);
  });
  it('an import report names a blocker without the e-mail', async () => {
    const blockers = (await call(getBatch, narrow, { id: batch })).body.data.revert_blockers;
    expect(blockers.length).toBeGreaterThan(0);
    for (const blocker of blockers) expect(blocker).not.toHaveProperty('email');
  });
  it('the co-creator is answered without the e-mail', async () => {
    const { cocreator } = (await call(getCocreator, narrow, { id: product })).body.data;
    expect(cocreator).toMatchObject({ email: null, percentage_bps: 100 });
  });
});

describe.each(Object.keys(readers))('%s reads buyer data as before', reader => {
  it('coupons, import report and co-creator', async () => {
    const key = readers[reader];
    session.sessionUser = key === null ? { id: admin.userId, email: admin.email } : null;
    try {
      expect((await stats(key)).recent_redemptions[0]).toMatchObject({ customer_email: buyer, transaction_id: order });
      expect((await call(getCoupon, key, { id: oto })).body.data).toMatchObject(shown());
      expect((await listed(key, `search=${encodeURIComponent(buyer)}`)).map(row => row.id)).toEqual([oto]);
      expect((await listed(key, 'sort=name&limit=100&type=oto')).map(row => row.id)).toContain(oto);
      expect((await call(getBatch, key, { id: batch })).body.data.revert_blockers[0].email).toContain('@example.com');
      expect((await call(getCocreator, key, { id: product })).body.data.cocreator.email).toBe(admin.email);
    } finally { session.sessionUser = null; }
  });
});

describe('a co-creator share is a money decision', () => {
  it.each([['products:write'], ['payments:write']])('a key with only %s cannot set or remove it', async scope => {
    const { key } = await makeKey(admin.adminId, [scope]);
    expect((await call(putCocreator, key, { method: 'PUT', id: product, body: { email: admin.email, rule: { percentage_bps: 9000 } } })).status).toBe(403);
    expect((await call(removeCocreator, key, { method: 'DELETE', id: product })).status).toBe(403);
    expect((await call(getCocreator, full, { id: product })).body.data.cocreator.percentage_bps).toBe(100);
  });
  it('products:write with payments:write and the administrator session can', async () => {
    expect((await call(removeCocreator, full, { method: 'DELETE', id: product })).status).toBe(204);
    session.sessionUser = { id: admin.userId, email: admin.email };
    try {
      expect((await call(putCocreator, null, { method: 'PUT', id: product, body: { email: admin.email, rule: { percentage_bps: 100 } } })).status).toBe(200);
    } finally { session.sessionUser = null; }
  });
});
