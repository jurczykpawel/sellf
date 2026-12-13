/**
 * access.revoked of a bundle component removed by a refund names the refunded order and the refund,
 * like the event of the bundle itself, also when the bundle's composition changed after the purchase.
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (capture_business_event)
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, expect, it } from 'vitest';
import { revokeTransactionAccess } from '@/lib/services/access-revocation';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

async function product(fields: Record<string, unknown> = {}) {
  const { data, error } = await db.from('products').insert({ name: 'Bundle event', slug: `bundle-event-${crypto.randomUUID()}`, price: 10, currency: 'PLN', ...fields }).select('id').single();
  expect(error).toBeNull();
  cleanup.push(() => db.from('products').delete().eq('id', data!.id));
  return data!.id as string;
}

async function revokedEvent(productId: string, userId: string) {
  const { data, error } = await db.from('business_events').select('payload').eq('event_type', 'access.revoked').eq('product_id', productId)
    .order('created_at', { ascending: false });
  expect(error).toBeNull();
  return data!.map(row => row.payload as Record<string, any>).find(payload => payload.customer?.userId === userId);
}

it.each([
  ['unchanged bundle', false],
  ['component later removed from the bundle', true],
])('component access.revoked after a full refund names the order and the refund (%s) @J731', async (_case, recompose) => {
  const bundle = await product({ is_bundle: true });
  const component = await product();
  expect((await db.from('bundle_items').insert({ bundle_product_id: bundle, component_product_id: component })).error).toBeNull();
  cleanup.push(() => db.from('bundle_items').delete().eq('bundle_product_id', bundle));
  const user = await db.auth.admin.createUser({ email: `bundle-event-${crypto.randomUUID()}@example.com`, email_confirm: true });
  expect(user.error).toBeNull();
  const userId = user.data.user!.id;
  cleanup.push(() => db.auth.admin.deleteUser(userId));
  cleanup.push(() => db.from('user_product_access').delete().eq('user_id', userId));
  const tx = await db.from('payment_transactions').insert({ product_id: bundle, user_id: userId, customer_email: user.data.user!.email, amount: 1000, currency: 'PLN', status: 'completed',
    session_id: `cs_test_${crypto.randomUUID().replaceAll('-', '')}`, stripe_payment_intent_id: `pi_${crypto.randomUUID().replaceAll('-', '')}` }).select('id,order_number').single();
  expect(tx.error).toBeNull();
  cleanup.push(() => db.from('payment_transactions').delete().eq('id', tx.data!.id));
  cleanup.push(() => db.from('business_events').delete().in('product_id', [bundle, component]));
  expect((await db.rpc('grant_product_and_bundle_components', { user_id_param: userId, product_id_param: bundle, transaction_id_param: tx.data!.id })).error).toBeNull();
  expect((await db.from('user_product_access').select('product_id').eq('user_id', userId)).data).toHaveLength(2);
  if (recompose) expect((await db.from('bundle_items').delete().eq('bundle_product_id', bundle)).error).toBeNull();

  // The refund routes: the order is saved as refunded, then the access it granted is revoked.
  expect((await db.from('payment_transactions').update({ status: 'refunded', refunded_amount: 1000 }).eq('id', tx.data!.id)).error).toBeNull();
  expect((await revokeTransactionAccess(db, { transactionId: tx.data!.id, userId, productId: bundle, sessionId: null })).warnings).toEqual([]);

  expect((await db.from('user_product_access').select('product_id').eq('user_id', userId)).data).toEqual([]);
  const order = { id: tx.data!.id, orderNumber: tx.data!.order_number };
  expect(await revokedEvent(bundle, userId)).toMatchObject({ sourceOrder: order, revocationReason: 'refund' });
  expect(await revokedEvent(component, userId)).toMatchObject({ sourceOrder: order, sourceOrders: [order], revocationReason: 'refund' });
});
