/** A free bundle gives each component a license under the component's own claim number. */
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAdminClient } from '@/lib/supabase/admin';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { parseLicenseClaims } from '@/lib/license-keys/format';
import { grantFreeProductAccess } from '@/lib/services/free-product-access';
import * as issuance from '@/lib/license-keys/issue';
import { emitFreeAccessLead } from '@/lib/services/free-access-events';
import { issueLicensesForOrder } from '@/lib/services/bundle-order';
import { runAuthMailRetries } from '@/lib/auth/magic-link/retry';
import { WebhookService } from '@/lib/services/webhook-service';
import { useSupabaseBuyerEmails } from '../../helpers/buyer-email-setting';
import { searchMessages } from '../../helpers/mailpit';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true, hasRateLimitSlot: async () => true, checkRateLimitForIdentifier: async () => true, getRateLimitIdentifier: async () => 'ip:203.0.113.7' }));
useSupabaseBuyerEmails();

const db = createAdminClient();
const users: string[] = [], products: string[] = [];
let seller = '';
const account = async () => {
  const user = (await db.auth.admin.createUser({ email: `parts-${randomUUID()}@example.com`, email_confirm: true })).data.user!;
  users.push(user.id);
  return { id: user.id, email: user.email! };
};
type Buyer = Awaited<ReturnType<typeof account>>;
type Item = { id: string; slug: string };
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
  const slug = `parts-${id}`;
  await db.from('products').insert({ id, name: slug, slug, price: 0, currency: 'PLN', is_active: true, seller_id: seller, issue_license_on_purchase: true, ...values }).throwOnError();
  return { id, slug };
}
async function bundleOf(components: Item[], values: { issue_license_on_purchase?: boolean } = {}) {
  const bundle = await product({ is_bundle: true, ...values });
  await db.from('bundle_items').insert(components.map((c, i) => ({ bundle_product_id: bundle.id, component_product_id: c.id, display_order: i }))).throwOnError();
  return bundle;
}
const claim = async (item: Item, user: Buyer) =>
  expect(await grantFreeProductAccess(db, db, { product: item, user, locale: 'en' })).toMatchObject({ accessGranted: true });
const remove = async (item: Item, user: Buyer, revoke_license = true) => {
  await db.rpc('mutate_access', { p_action: 'revoke', p_user_id: user.id, p_product_id: item.id,
    p_values: { revoke_license }, p_actor: { type: 'user', id: seller } }).throwOnError();
};
const rows = async (user: Buyer) => (await db.from('issued_licenses').select('id,product_id,order_id,license_key,revoked_at').eq('user_id', user.id).order('issued_at').throwOnError()).data;
const keysOf = async (user: Buyer, item: Item) => (await rows(user)).filter(row => row.product_id === item.id);
const only = async (user: Buyer, item: Item) => {
  const found = await keysOf(user, item);
  expect(found).toHaveLength(1);
  return found[0].license_key;
};
/** What a verifier answers: the revocation list names the order number carried by the token. */
const dead = async (token: string) => {
  const hash = createHash('sha256').update(parseLicenseClaims(token)!.order).digest('hex');
  const { data } = await db.rpc('seller_revoked_orders', { seller, hash_prefix: hash.slice(0, 4) }).throwOnError();
  return (data as { order_hash: string }[]).some(row => row.order_hash === hash);
};
const mailText = async (email: string) => {
  for (let attempt = 0; attempt < 30; attempt++) {
    const parked = await db.from('auth_mail_retries').update({ next_attempt_at: new Date(0).toISOString() }).eq('email', email).select('id').throwOnError();
    if (!parked.data.length) {
      const found = await searchMessages(email);
      return Promise.all(found.map(async m => (await (await fetch(`${process.env.MAILPIT_URL}/api/v1/message/${m.ID}`)).json()).HTML as string));
    }
    await new Promise(resolve => setTimeout(resolve, 500));
    await runAuthMailRetries(db);
  }
  throw new Error('Own mail still queued');
};
const parts = async (values: { issue_license_on_purchase?: boolean } = {}) => {
  const a = await product(), b = await product(), bundle = await bundleOf([a, b], values);
  return { a, b, bundle, buyer: await account() };
};

describe('licenses of a free bundle', () => {
  it('recovers all keys once after registration fails', async () => {
    const { bundle, buyer } = await parts();
    const rpc = db.rpc.bind(db);
    const broken = new Proxy(db, { get(target, key) {
      if (key === 'rpc') return (name: string, args: object) => name === 'claim_license_mail'
        ? Promise.resolve({ error: { message: 'unavailable' } }) : rpc(name as never, args as never);
      return Reflect.get(target, key);
    } });
    await grantFreeProductAccess(broken, broken, { product: bundle, user: buyer, locale: 'en' });
    expect(await rows(buyer)).toHaveLength(3);
    expect(await searchMessages(buyer.email)).toHaveLength(0);
    await claim(bundle, buyer);
    await claim(bundle, buyer);
    const mails = await mailText(buyer.email);
    expect(mails).toHaveLength(1);
    for (const key of await rows(buyer)) expect(mails[0]).toContain(key.license_key);
  });

  it('mails the new keys when an earlier component key has expired', async () => {
    const { a, b, bundle, buyer } = await parts();
    await claim(a, buyer);
    await mailText(buyer.email);
    await db.from('issued_licenses').update({ expires_at: new Date(Date.now() - 86_400_000).toISOString() }).eq('user_id', buyer.id).throwOnError();
    await claim(bundle, buyer);
    const [latest] = await mailText(buyer.email);
    for (const item of [bundle, b]) expect(latest).toContain(await only(buyer, item));
    expect(latest).not.toContain(await only(buyer, a));
  });

  it('delivers each key once when a second claim overtakes the first', async () => {
    const { bundle, buyer } = await parts();
    const issue = issuance.issueLicense;
    const spy = vi.spyOn(issuance, 'issueLicense').mockImplementationOnce(async (...args) => {
      const parent = await issue(...args);
      await claim(bundle, buyer);
      return parent;
    });
    try { await claim(bundle, buyer); } finally { spy.mockRestore(); }
    const mails = await mailText(buyer.email);
    expect(await rows(buyer)).toHaveLength(3);
    for (const key of await rows(buyer)) expect(mails.filter(m => m.includes(key.license_key))).toHaveLength(1);
  });

  it('numbers each component license by its own claim and mails all keys once', async () => {
    const { a, b, bundle, buyer } = await parts();
    const trigger = vi.spyOn(WebhookService, 'trigger');
    await claim(bundle, buyer);
    const lead = trigger.mock.calls.find(call => call[0] === 'lead.captured')![1] as { licenses: { productId: string }[] };
    trigger.mockRestore();
    const issued = await rows(buyer);
    expect(Object.fromEntries(issued.map(l => [l.product_id, l.order_id]))).toEqual({
      [bundle.id]: `free_${buyer.id}_${bundle.id}`, [a.id]: `free_${buyer.id}_${a.id}`, [b.id]: `free_${buyer.id}_${b.id}`,
    });
    expect(lead.licenses.map(l => l.productId)).toEqual([bundle.id, a.id, b.id]);
    const mails = await mailText(buyer.email);
    expect(mails).toHaveLength(1);
    for (const license of issued) expect(mails[0]).toContain(license.license_key);
  });

  it('removing one component turns off only its key, and a repeated claim gives it a new one', async () => {
    const { a, b, bundle, buyer } = await parts();
    await claim(bundle, buyer);
    const [aKey, bKey, bundleKey] = [await only(buyer, a), await only(buyer, b), await only(buyer, bundle)];
    await remove(a, buyer);
    expect([await dead(aKey), await dead(bKey), await dead(bundleKey)]).toEqual([true, false, false]);

    let previous = aKey;
    for (let round = 0; round < 2; round++) {
      await claim(bundle, buyer);
      const fresh = (await keysOf(buyer, a)).filter(l => !l.revoked_at);
      expect(fresh).toHaveLength(1);
      expect(await dead(fresh[0].license_key)).toBe(false);
      const [latest] = await mailText(buyer.email);
      expect(latest).toContain(fresh[0].license_key);
      for (const other of [previous, bKey, bundleKey]) expect(latest).not.toContain(other);
      await claim(bundle, buyer);
      expect(await mailText(buyer.email)).toHaveLength(2 + round);
      previous = fresh[0].license_key;
      await remove(a, buyer);
      expect([await dead(previous), await dead(bKey)]).toEqual([true, false]);
    }
    expect(await keysOf(buyer, b)).toHaveLength(1);
  });

  it('a component key revoked while the access stayed is not issued or sent again', async () => {
    const { a, bundle, buyer } = await parts();
    await claim(bundle, buyer);
    const aKey = await only(buyer, a);
    await db.from('issued_licenses').update({ revoked_at: new Date().toISOString(), revocation_reason: 'manual' }).eq('license_key', aKey).throwOnError();
    const trigger = vi.spyOn(WebhookService, 'trigger').mockResolvedValue(undefined as never);
    try {
      expect(await emitFreeAccessLead(db, { product: bundle, user: buyer, locale: 'en' }, { data: { leadId: randomUUID() }, sendMail: true })).toBe(true);
      await claim(bundle, buyer);
      expect(JSON.stringify(trigger.mock.calls.map(call => call[1]))).not.toContain(aKey);
    } finally { trigger.mockRestore(); }
    expect(await keysOf(buyer, a)).toHaveLength(1);
    expect(await mailText(buyer.email)).toHaveLength(1);
  });

  it('removing the bundle turns off all its keys, and a new claim replaces them', async () => {
    const { a, b, bundle, buyer } = await parts();
    await claim(bundle, buyer);
    const old = (await rows(buyer)).map(l => l.license_key);
    await remove(bundle, buyer);
    for (const key of old) expect(await dead(key)).toBe(true);

    await claim(bundle, buyer);
    for (const item of [a, b, bundle]) {
      const latest = (await keysOf(buyer, item)).at(-1)!.license_key;
      expect(old).not.toContain(latest);
      expect(await dead(latest)).toBe(false);
    }
  });

  it('removing the bundle without revoking keeps every key', async () => {
    const { bundle, buyer } = await parts();
    await claim(bundle, buyer);
    await remove(bundle, buyer, false);
    for (const license of await rows(buyer)) expect(await dead(license.license_key)).toBe(false);
  });

  it('a bundle without a license of its own leaves the component keys on when removed', async () => {
    const { a, b, bundle, buyer } = await parts({ issue_license_on_purchase: false });
    await claim(bundle, buyer);
    const keys = [await only(buyer, a), await only(buyer, b)];
    expect(await mailText(buyer.email)).toHaveLength(1);
    await remove(bundle, buyer);
    for (const key of keys) expect(await dead(key)).toBe(false);
  });

  it.each([true, false])('a component claimed on its own first keeps one key, also without the bundle (bundle license: %s)', async licensed => {
    const { a, b, bundle, buyer } = await parts({ issue_license_on_purchase: licensed });
    await claim(a, buyer);
    const own = await only(buyer, a);
    expect(await mailText(buyer.email)).toHaveLength(1);
    await claim(bundle, buyer);
    expect(await only(buyer, a)).toBe(own);
    const mails = await mailText(buyer.email);
    expect(mails).toHaveLength(2);
    for (const license of await rows(buyer)) expect(mails[0]).toContain(license.license_key);
    const bKey = await only(buyer, b);
    await remove(bundle, buyer);
    expect([await dead(own), await dead(bKey)]).toEqual([false, licensed]);
  });

  it('a component shared by two bundles stays on until the last of them is removed', async () => {
    const a = await product(), x = await bundleOf([a]), y = await bundleOf([a]), buyer = await account();
    await claim(x, buyer);
    await claim(y, buyer);
    const aKey = await only(buyer, a), yKey = await only(buyer, y);
    await remove(x, buyer);
    expect([await dead(aKey), await dead(yKey)]).toEqual([false, false]);
    await remove(y, buyer);
    expect([await dead(aKey), await dead(yKey)]).toEqual([true, true]);
  });

  it('keys issued under the bundle number stay, and a repeated claim adds no second one', async () => {
    const { a, b, bundle, buyer } = await parts();
    await db.rpc('grant_free_for_user', { p_user_id: buyer.id, product_slug_param: bundle.slug, coupon_code_param: null, p_request_id: null }).throwOnError();
    const legacy = `free_${buyer.id}_${bundle.id}`;
    await issueLicensesForOrder(db, { productIds: [bundle.id, a.id, b.id], orderId: legacy, email: buyer.email, userId: buyer.id });
    const before = await rows(buyer);
    await claim(bundle, buyer);
    expect(await emitFreeAccessLead(db, { product: bundle, user: buyer, locale: 'en' }, { data: { leadId: randomUUID() }, sendMail: false })).toBe(true);
    expect(await rows(buyer)).toEqual(before);

    const added = await product();
    await db.from('bundle_items').insert({ bundle_product_id: bundle.id, component_product_id: added.id, display_order: 2 }).throwOnError();
    await claim(bundle, buyer);
    expect((await keysOf(buyer, added)).map(l => l.order_id)).toEqual([`free_${buyer.id}_${added.id}`]);
    expect(await rows(buyer)).toHaveLength(4);
  });
});
