/**
 * A full refund that Stripe fails gives the buyer the purchase back (W376, REG rc.7 order 1924).
 * pm_card_refundFail: the refund reads succeeded, a few minutes later Stripe fails it (refund.failed),
 * returns the money to the seller's balance and the charge reads amount_refunded 0.
 * @see supabase/migrations/20261118000000_release_2026_11_1.sql (restore_order_after_failed_refund)
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { test, expect } from '../helpers/proxy-test';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { API_SCOPES } from '@/lib/api/scope-constants';
import { insertTestApiKey } from '../helpers/api-key';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
async function insert(table: string, value: object) {
  const { data, error } = await db.from(table).insert(value).select().single();
  if (error) throw new Error(error.message);
  return data;
}
async function count(table: string, column: string, value: string, extra?: [string, string]) {
  let query = db.from(table).select('id').eq(column, value);
  if (extra) query = query.eq(extra[0], extra[1]);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data.length;
}

test('a full refund Stripe fails restores the buyer access and shows the failed refund @J34', async ({ request }) => {
  test.setTimeout(600000);
  expect(process.env.STRIPE_SECRET_KEY).toMatch(/^sk_test_/);
  expect(new URL(process.env.SUPABASE_URL!).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);
  const run = randomUUID();
  const product = await insert('products', { name: 'Refund failure access', slug: `refund-fail-${run}`, price: 11,
    currency: 'PLN', is_active: true });
  const users: string[] = [];
  let apiKeyId: string | undefined;
  let apiAdminId: string | undefined;
  try {
    const { data: apiUser, error: apiUserError } = await db.auth.admin.createUser({ email: `api-fail-${run}@example.com`, email_confirm: true });
    if (apiUserError) throw apiUserError;
    users.push(apiUser.user!.id);
    const admin = await insert('admin_users', { user_id: apiUser.user!.id }); apiAdminId = admin.id;
    const apiKey = `sf_test_${randomBytes(32).toString('hex')}`;
    apiKeyId = (await insertTestApiKey(db, apiKey, { admin_user_id: admin.id, name: 'Refund failure',
      scopes: [API_SCOPES.PAYMENTS_READ, API_SCOPES.PAYMENTS_REFUND], is_active: true })).data.id;
    const headers = { Authorization: `Bearer ${apiKey}` };
    const { data: buyer, error: buyerError } = await db.auth.admin.createUser({ email: `buyer-fail-${run}@example.com`, email_confirm: true });
    if (buyerError) throw buyerError;
    const buyerId = buyer.user!.id; users.push(buyerId);

    const orders: { transaction: Record<string, any>; guest: boolean }[] = [];
    for (const guest of [false, true]) {
      const intent = await stripe.paymentIntents.create({ amount: 1100, currency: 'pln', payment_method: 'pm_card_refundFail',
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' }, confirm: true });
      const email = guest ? `guest-fail-${run}@example.com` : `buyer-fail-${run}@example.com`;
      const transaction = await insert('payment_transactions', { product_id: product.id, amount: intent.amount, currency: 'PLN',
        customer_email: email, user_id: guest ? null : buyerId, session_id: intent.id, stripe_payment_intent_id: intent.id,
        status: 'completed', paid_at: new Date().toISOString() });
      if (guest) {
        await insert('guest_purchases', { product_id: product.id, customer_email: email, transaction_amount: intent.amount,
          session_id: intent.id, transaction_id: transaction.id });
      } else {
        await insert('user_product_access', { user_id: buyerId, product_id: product.id });
      }
      orders.push({ transaction, guest });
    }
    const held = () => Promise.all(orders.map(({ transaction, guest }) => guest
      ? count('guest_purchases', 'transaction_id', transaction.id)
      : count('user_product_access', 'user_id', buyerId, ['product_id', product.id])));

    const refunds: string[] = [];
    for (const { transaction } of orders) {
      const response = await request.post(`/api/v1/payments/${transaction.id}/refund`, { headers, data: { reason: 'requested_by_customer' } });
      expect(response.status(), await response.text()).toBe(200);
      const body = (await response.json()).data;
      expect(body).toMatchObject({ payment_status: 'refunded', refund: { status: 'succeeded' } });
      refunds.push(body.refund.id);
    }
    // The accepted full refund takes the purchase away from both buyers.
    expect(await held()).toEqual([0, 0]);

    for (const id of refunds) {
      await expect.poll(async () => (await stripe.refunds.retrieve(id)).status, { timeout: 300000, intervals: [5000] }).toBe('failed');
    }
    // refund.failed reaches the local webhook through stripe listen; the money stayed, so the purchase comes back.
    await expect.poll(held, { timeout: 120000, intervals: [2000] }).toEqual([1, 1]);
    for (const { transaction } of orders) {
      const { data: stored } = await db.from('payment_transactions').select('status,refund_status,refunded_amount').eq('id', transaction.id).single();
      expect(stored).toEqual({ status: 'completed', refund_status: 'failed', refunded_amount: 0 });
      const listed = await request.get(`/api/v1/payments?search=${encodeURIComponent(transaction.customer_email)}`, { headers });
      expect(listed.status()).toBe(200);
      const row = (await listed.json()).data.find((item: { id: string }) => item.id === transaction.id);
      expect(row.refund).toMatchObject({ status: 'failed' });
    }
  } finally {
    await db.from('guest_purchases').delete().eq('product_id', product.id);
    await db.from('user_product_access').delete().eq('product_id', product.id);
    await db.from('payment_transactions').delete().eq('product_id', product.id);
    await db.from('products').delete().eq('id', product.id);
    if (apiKeyId) await db.from('api_keys').delete().eq('id', apiKeyId);
    if (apiAdminId) await db.from('admin_actions').delete().eq('admin_id', users[0]);
    if (apiAdminId) await db.from('admin_users').delete().eq('id', apiAdminId);
    for (const id of users) await db.auth.admin.deleteUser(id);
  }
});
