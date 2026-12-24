/**
 * A buyer reads of an own order the listed columns only; order data kept in metadata stays with the server,
 * and "My purchases" gets the coupon discount from the purchases function. REQUIRES: Supabase running locally.
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.SUPABASE_URL!;
const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const buyer = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const run = crypto.randomUUID();
const email = `order-meta-${run}@example.com`;
let userId = '', productId = '', orderId = '';

beforeAll(async () => {
  const user = await db.auth.admin.createUser({ email, password: 'Order-meta-123', email_confirm: true });
  expect(user.error).toBeNull(); userId = user.data.user!.id;
  expect((await buyer.auth.signInWithPassword({ email, password: 'Order-meta-123' })).error).toBeNull();
  const product = await db.from('products').insert({ name: 'Metadata course', slug: `order-meta-${run}`, price: 100, currency: 'PLN', is_active: true }).select('id').single();
  expect(product.error).toBeNull(); productId = product.data!.id;
  const order = await db.from('payment_transactions').insert({ session_id: `cs_test_${run.replaceAll('-', '')}`, user_id: userId, product_id: productId,
    customer_email: email, amount: 9000, currency: 'PLN', status: 'completed', metadata: { coupon_discount: '10.00', note: 'seller only' } }).select('id').single();
  expect(order.error).toBeNull(); orderId = order.data!.id;
});
afterAll(async () => {
  await db.from('payment_transactions').delete().eq('product_id', productId);
  await db.from('products').delete().eq('id', productId);
  await db.auth.admin.deleteUser(userId);
});

describe('order data a buyer reads', () => {
  it.each(['metadata', '*'])('refuses a read of %s of an own order', async columns => {
    const read = await buyer.from('payment_transactions').select(columns).eq('id', orderId);
    expect(read.error?.code).toBe('42501');
    expect(read.data).toBeNull();
  });
  it('gives the other listed columns', async () => {
    const read = await buyer.from('payment_transactions')
      .select('id,user_id,product_id,status,amount,currency,created_at,order_details,refunded_at,session_id,stripe_payment_intent_id').eq('id', orderId);
    expect(read.error).toBeNull();
    expect(read.data).toHaveLength(1);
  });
  it('gives the coupon discount of a purchase', async () => {
    const read = await buyer.rpc('get_user_purchases_with_refund_status');
    expect(read.error).toBeNull();
    expect(read.data).toMatchObject([{ transaction_id: orderId, coupon_discount: '10.00' }]);
  });
});
