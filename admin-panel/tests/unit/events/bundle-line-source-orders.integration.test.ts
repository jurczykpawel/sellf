/**
 * access.* of a component names an order only when that order granted the component: an add-on bundle
 * counts with the composition saved when the order granted it, not with the bundle's current one.
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (W391f: capture_business_event)
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, expect, it } from 'vitest';
import { mutateAccess } from '@/lib/services/business-events';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

async function product(fields: Record<string, unknown> = {}) {
  const { data, error } = await db.from('products').insert({ name: 'Line bundle event', slug: `line-bundle-${crypto.randomUUID()}`, price: 10, currency: 'PLN', ...fields }).select('id').single();
  expect(error).toBeNull();
  cleanup.push(() => db.from('products').delete().eq('id', data!.id));
  cleanup.push(() => db.from('business_events').delete().eq('product_id', data!.id));
  return data!.id as string;
}

/** A paid order of `main` with the add-on bundle `addOn` as its order bump line. */
async function orderWithAddOn(main: string, addOn: string, buyer: { userId: string | null; email: string }) {
  const tx = await db.from('payment_transactions').insert({ product_id: main, user_id: buyer.userId, customer_email: buyer.email, amount: 2000, currency: 'PLN', status: 'completed',
    session_id: `cs_test_${crypto.randomUUID().replaceAll('-', '')}`, stripe_payment_intent_id: `pi_${crypto.randomUUID().replaceAll('-', '')}` }).select('id,order_number').single();
  expect(tx.error).toBeNull();
  cleanup.push(() => db.from('payment_transactions').delete().eq('id', tx.data!.id));
  expect((await db.from('payment_line_items').insert([
    { transaction_id: tx.data!.id, product_id: main, item_type: 'main_product', quantity: 1, unit_price: 10, total_price: 10, currency: 'PLN' },
    { transaction_id: tx.data!.id, product_id: addOn, item_type: 'order_bump', quantity: 1, unit_price: 10, total_price: 10, currency: 'PLN' },
  ])).error).toBeNull();
  return { id: tx.data!.id as string, orderNumber: tx.data!.order_number as string };
}

async function grantedEvent(productId: string, userId: string) {
  const { data, error } = await db.from('business_events').select('payload').eq('event_type', 'access.granted').eq('product_id', productId);
  expect(error).toBeNull();
  return data!.map(row => row.payload as Record<string, any>).find(payload => payload.customer?.userId === userId);
}

async function buyer(confirmed = true) {
  const email = `line-bundle-${crypto.randomUUID()}@example.com`;
  return { email, create: async () => {
    const user = await db.auth.admin.createUser({ email, email_confirm: confirmed });
    expect(user.error).toBeNull();
    const userId = user.data.user!.id;
    cleanup.push(() => db.auth.admin.deleteUser(userId));
    cleanup.push(() => db.from('user_product_access').delete().eq('user_id', userId));
    return userId;
  } };
}

it('a component added to an add-on bundle after the purchase does not name that order @J731', async () => {
  const main = await product();
  const addOn = await product({ is_bundle: true });
  const component = await product();
  const person = await buyer();
  const userId = await person.create();
  await orderWithAddOn(main, addOn, { userId, email: person.email });
  // The add-on bundle gains the component only after the order.
  expect((await db.from('bundle_items').insert({ bundle_product_id: addOn, component_product_id: component })).error).toBeNull();
  cleanup.push(() => db.from('bundle_items').delete().eq('bundle_product_id', addOn));

  expect((await mutateAccess(db, 'grant', userId, { type: 'user', id: userId }, {}, undefined, component).single()).error).toBeNull();
  expect(await grantedEvent(component, userId)).toMatchObject({ sourceOrder: null, sourceOrders: [] });
});

it('a component granted when a guest claims an add-on bundle names that order, also after the bundle changed @J731', async () => {
  const main = await product();
  const addOn = await product({ is_bundle: true });
  const component = await product();
  expect((await db.from('bundle_items').insert({ bundle_product_id: addOn, component_product_id: component })).error).toBeNull();
  cleanup.push(() => db.from('bundle_items').delete().eq('bundle_product_id', addOn));
  const person = await buyer();
  const order = await orderWithAddOn(main, addOn, { userId: null, email: person.email });
  expect((await db.from('guest_purchases').insert({ customer_email: person.email, product_id: addOn, transaction_amount: 10, transaction_id: order.id })).error).toBeNull();
  cleanup.push(() => db.from('guest_purchases').delete().eq('transaction_id', order.id));

  const userId = await person.create();
  expect((await db.rpc('claim_guest_purchases_for_user', { p_user_id: userId })).error).toBeNull();
  const access = await db.from('user_product_access').select('id').eq('user_id', userId).eq('product_id', component).single();
  expect(access.error).toBeNull();
  expect(await grantedEvent(component, userId)).toMatchObject({ sourceOrders: [order] });

  // Later events still name the order that granted the component, though the bundle no longer holds it.
  expect((await db.from('bundle_items').delete().eq('bundle_product_id', addOn)).error).toBeNull();
  expect((await mutateAccess(db, 'update', userId, { type: 'user', id: userId }, { access_expires_at: new Date(Date.now() + 86400_000).toISOString() }, access.data!.id).single()).error).toBeNull();
  const { data } = await db.from('business_events').select('payload').eq('event_type', 'access.updated').eq('product_id', component);
  expect(data!.map(row => row.payload as Record<string, any>).find(payload => payload.customer?.userId === userId)).toMatchObject({ sourceOrders: [order] });
});
