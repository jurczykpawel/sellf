/**
 * A bundle bought as an order bump grants its components to every buyer of the order, signed in or a guest
 * claiming later, and the order records them, so a full refund takes them back the same way.
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (W391fr: grant_product_and_bundle_components)
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { revokeTransactionAccess } from '@/lib/services/access-revocation';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const txs: string[] = []; const users: string[] = [];
let main: string, bundle: string, component: string, offer: string;
async function checked<T>(r: { data: T; error: unknown }): Promise<NonNullable<T>> {
  if (r.error) throw r.error; return r.data!;
}
async function product(fields: Record<string, unknown> = {}) {
  const slug = `bump-bundle-${crypto.randomUUID()}`;
  return (await checked(await db.from('products').insert({ name: slug, slug, price: 100, currency: 'PLN', is_active: true, price_includes_vat: true, ...fields }).select('id').single())).id as string;
}
beforeAll(async () => {
  main = await product(); bundle = await product({ is_bundle: true }); component = await product();
  await checked(await db.from('bundle_items').insert({ bundle_product_id: bundle, component_product_id: component }));
  offer = (await checked(await db.from('order_bumps').insert({ main_product_id: main, bump_product_id: bundle, bump_title: 'Bundle add-on' }).select('id').single())).id;
});
afterAll(async () => {
  await db.from('guest_purchases').delete().in('transaction_id', txs);
  await db.from('payment_transactions').delete().in('id', txs);
  for (const id of users) await db.auth.admin.deleteUser(id);
  await db.from('order_bumps').delete().eq('id', offer);
  await db.from('bundle_items').delete().eq('bundle_product_id', bundle);
  await db.from('business_events').delete().in('product_id', [main, bundle, component]);
  await db.from('products').delete().in('id', [main, bundle, component]);
});

const line = (extra: Record<string, unknown> = {}) => ({ product_id: main, item_type: 'main_product', quantity: 1, unit_price: 100, total_price: 100, discounted_total: 100, currency: 'PLN', product_name: 'Main', tax_behavior: 'inclusive', vat_rate: 0, ...extra });
async function paidOrder(email: string, userId: string | null) {
  const placed = await checked(await db.rpc('place_order', {
    p_order: { payment_provider: 'stripe', product_id: main, customer_email: email, currency: 'PLN', session_id: `cs_${crypto.randomUUID().replaceAll('-', '')}`, ...(userId ? { user_id: userId } : {}) },
    p_lines: [line(), line({ product_id: bundle, item_type: 'order_bump', order_bump_id: offer, unit_price: 20, total_price: 20, discounted_total: 20, product_name: 'Bundle add-on' })],
  }));
  txs.push(placed.transaction_id);
  const tx = await checked(await db.from('payment_transactions').select('*').eq('id', placed.transaction_id).single());
  const done = await db.rpc('process_stripe_payment_completion_with_bump', { session_id_param: tx.session_id, product_id_param: main, customer_email_param: email,
    amount_total: tx.amount, currency_param: 'PLN', ...(userId ? { user_id_param: userId } : {}), bump_product_ids_param: [bundle] });
  expect(done.error).toBeNull(); expect(done.data).toMatchObject({ success: true });
  return tx as { id: string; session_id: string };
}
async function buyer(email: string) {
  const r = await checked(await db.auth.admin.createUser({ email, email_confirm: true })); users.push(r.user.id); return r.user.id;
}
const owned = async (userId: string) => (await checked(await db.from('user_product_access').select('product_id').eq('user_id', userId))).map(r => r.product_id).sort();

it.each([
  ['a signed-in buyer', true],
  ['a guest who registers later', false],
])('grants the components of a bundle bought as an order bump to %s and a full refund takes them back @J731', async (_case, signedIn) => {
  const email = `bump-bundle-${crypto.randomUUID()}@example.com`;
  const early = signedIn ? await buyer(email) : null;
  const tx = await paidOrder(email, early);
  const userId = early ?? await buyer(email);
  expect(await owned(userId)).toEqual([main, bundle, component].sort());
  expect(await checked(await db.from('order_bundle_components').select('bundle_product_id,component_product_id').eq('transaction_id', tx.id)))
    .toEqual([{ bundle_product_id: bundle, component_product_id: component }]);

  await checked(await db.from('payment_transactions').update({ status: 'refunded', refunded_amount: 12000 }).eq('id', tx.id));
  expect((await revokeTransactionAccess(db, { transactionId: tx.id, userId, productId: main, sessionId: tx.session_id })).warnings).toEqual([]);
  expect(await owned(userId)).toEqual([]);
});
