/**
 * A Stripe payment of this installation is already taken when completion runs. When the product changed while the
 * buyer was paying (promotion ended, price, order bump, currency or the pay-what-you-want minimum changed) or the
 * saved order no longer matches the charge, the order is completed at the amount and currency Stripe charged, access
 * follows the product, and the payment waits for the administrator (one reconciliation record with the order to
 * keep or refund). A charge below the price that no earlier price explains (or in another currency) is never
 * granted: completion rejects it with its reason, which the webhook records (stripe-instance-marker.behavioral).
 * Payments without this installation's marker and broken orders keep being rejected.
 * @see supabase/migrations/20261118000000_release_2026_12_0.sql (_record_payment_reconciliation)
 * @see src/lib/stripe/payment-reconciliation.ts
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const RECONCILIATION = 'stripe_payment_needs_reconciliation';
const products: string[] = [];
let productId: string, email: string;

const sessionId = () => `cs_${crypto.randomUUID().replaceAll('-', '')}`;
async function createProduct(fields: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await db.from('products').insert({ slug: `paid-${crypto.randomUUID()}`, name: 'Paid course',
    price: 100, currency: 'PLN', is_active: true, vat_exempt: true, price_includes_vat: true, ...fields }).select('id').single();
  expect(error).toBeNull();
  products.push(data!.id);
  return data!.id;
}
interface Completion { session: string; amount: number; currency?: string; bumps?: string[]; coupon?: string; own?: boolean }
function complete({ session, amount, currency = 'PLN', bumps, coupon, own = true }: Completion) {
  return db.rpc('process_stripe_payment_completion_with_bump', {
    session_id_param: session, product_id_param: productId, customer_email_param: email, amount_total: amount,
    currency_param: currency, bump_product_ids_param: bumps, coupon_id_param: coupon, allow_inactive_product_param: own,
  });
}
/** Completes twice (Stripe redelivery) and checks one order at the charged amount, one record and the granted access. */
async function expectRecordedOnce(payment: Completion, reason: string, access: string[]) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await complete(payment);
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ success: true });
  }
  const orders = await db.from('payment_transactions').select('id,status,amount,currency,order_number,metadata')
    .eq('session_id', payment.session);
  expect(orders.error).toBeNull();
  expect(orders.data).toHaveLength(1);
  const order = orders.data![0];
  expect(order).toMatchObject({ status: 'completed', amount: payment.amount, currency: payment.currency ?? 'PLN',
    metadata: { reconciliation_reason: reason } });
  const records = await db.from('admin_actions').select('target_type,details').eq('action', RECONCILIATION)
    .eq('target_id', payment.session);
  expect(records.data).toHaveLength(1);
  expect(records.data![0]).toMatchObject({ target_type: 'stripe_payment', details: { reason, transaction_id: order.id,
    order_number: order.order_number, product_id: productId, amount: payment.amount, currency: payment.currency ?? 'PLN',
    customer_email: email, severity: 'WARNING', context: 'payment_reconciliation' } });
  const granted = await db.from('guest_purchases').select('product_id').eq('transaction_id', order.id);
  expect(granted.data?.map(row => row.product_id)).toEqual(access);
  return order;
}
async function expectRejected(payment: Completion, reason?: string) {
  const result = await complete(payment);
  expect(result.error !== null || result.data?.success === false).toBe(true);
  if (reason) expect(result.data).toMatchObject({ success: false, error_kind: 'data', reconciliation_reason: reason });
  expect((await db.from('payment_transactions').select('id,status').eq('session_id', payment.session)).data)
    .toEqual((await db.from('payment_transactions').select('id,status').eq('session_id', payment.session).eq('status', 'pending')).data);
  expect((await db.from('admin_actions').select('id').eq('action', RECONCILIATION).eq('target_id', payment.session)).data).toEqual([]);
}

beforeEach(async () => {
  email = `paid-${crypto.randomUUID()}@example.com`;
  productId = await createProduct();
});
afterEach(async () => {
  const sessions = (await db.from('payment_transactions').select('session_id').in('product_id', products)).data ?? [];
  if (sessions.length) await db.from('admin_actions').delete().eq('action', RECONCILIATION)
    .in('target_id', sessions.map(row => row.session_id));
  await db.from('coupon_reservations').delete().eq('customer_email', email);
  await db.from('coupon_redemptions').delete().eq('customer_email', email);
  for (const table of ['guest_purchases', 'payment_transactions']) await db.from(table).delete().in('product_id', products);
  await db.from('order_bumps').delete().in('main_product_id', products);
  await db.from('products').delete().in('id', products.splice(0));
});

describe('a product changed while the buyer was paying', () => {
  it('records a payment at the promotional price after the promotion ended', async () => {
    expect((await db.from('products').update({ sale_price: 80, sale_price_until: '2000-01-01T00:00:00Z' })
      .eq('id', productId)).error).toBeNull();
    await expectRecordedOnce({ session: sessionId(), amount: 8000 }, 'price_changed', [productId]);
  });

  it('records a coupon payment above a price lowered during payment', async () => {
    const coupon = await db.from('coupons').insert({ code: `PAID-${crypto.randomUUID()}`, discount_type: 'percentage',
      discount_value: 10 }).select('id').single();
    expect(coupon.error).toBeNull();
    try {
      expect((await db.from('products').update({ price: 50 }).eq('id', productId)).error).toBeNull();
      await expectRecordedOnce({ session: sessionId(), amount: 9000, coupon: coupon.data!.id }, 'price_changed', [productId]);
    } finally {
      await db.from('coupon_redemptions').delete().eq('coupon_id', coupon.data!.id);
      await db.from('coupons').delete().eq('id', coupon.data!.id);
    }
  });

  it('records a payment whose order bump was removed, granting what still exists', async () => {
    const bump = await createProduct({ price: 20 });
    expect((await db.from('order_bumps').insert({ main_product_id: productId, bump_product_id: bump, bump_title: 'Extra' })).error).toBeNull();
    expect((await db.from('order_bumps').delete().eq('main_product_id', productId)).error).toBeNull();
    const order = await expectRecordedOnce({ session: sessionId(), amount: 12000, bumps: [bump] }, 'bump_unavailable', [productId]);
    const record = await db.from('admin_actions').select('details').eq('action', RECONCILIATION).eq('target_id', (await db
      .from('payment_transactions').select('session_id').eq('id', order.id).single()).data!.session_id).single();
    expect(record.data?.details).toMatchObject({ missing_bump_product_ids: [bump] });
    expect((await db.from('payment_line_items').select('item_type,total_price').eq('transaction_id', order.id)).data)
      .toEqual([{ item_type: 'main_product', total_price: 120 }]);
  });

  it('holds a payment below the price that no ended promotion explains', async () => {
    expect((await db.from('products').update({ price: 150 }).eq('id', productId)).error).toBeNull();
    await expectRejected({ session: sessionId(), amount: 10000 }, 'price_changed');
  });

  it('holds a pay-what-you-want payment that went below a minimum raised during payment', async () => {
    expect((await db.from('products').update({ allow_custom_price: true, custom_price_min: 80 }).eq('id', productId)).error).toBeNull();
    await expectRejected({ session: sessionId(), amount: 5000 }, 'below_minimum');
  });

  it('holds a payment in another currency after the product currency changed', async () => {
    expect((await db.from('products').update({ currency: 'EUR' }).eq('id', productId)).error).toBeNull();
    await expectRejected({ session: sessionId(), amount: 10000 }, 'currency_changed');
  });

  it('keeps an inactive order bump of this installation as a normal order', async () => {
    const bump = await createProduct({ price: 20 });
    expect((await db.from('order_bumps').insert({ main_product_id: productId, bump_product_id: bump, bump_title: 'Extra',
      is_active: false })).error).toBeNull();
    const session = sessionId();
    expect((await complete({ session, amount: 12000, bumps: [bump] })).data).toMatchObject({ success: true });
    expect((await db.from('admin_actions').select('id').eq('action', RECONCILIATION).eq('target_id', session)).data).toEqual([]);
  });

  it('keeps rejecting a payment without this installation marker', async () => {
    expect((await db.from('products').update({ sale_price: 80, sale_price_until: '2000-01-01T00:00:00Z' })
      .eq('id', productId)).error).toBeNull();
    await expectRejected({ session: sessionId(), amount: 8000, own: false });
  });
});

async function placeOrder(session: string): Promise<void> {
  const placed = await db.rpc('place_order', {
    p_order: { payment_provider: 'stripe', product_id: productId, customer_email: email, session_id: session, currency: 'PLN' },
    p_lines: [{ product_id: productId, item_type: 'main_product', product_name: 'Paid course', quantity: 1, unit_price: 100,
      total_price: 100, discounted_total: 100, currency: 'PLN', tax_behavior: 'inclusive', vat_rate: 0, vat_exempt: true }],
  });
  expect(placed.error).toBeNull();
  expect(placed.data).toMatchObject({ success: true });
}

describe('a saved order that does not match the charge', () => {
  it('records the saved order charged above its amount', async () => {
    const session = sessionId();
    await placeOrder(session);
    await expectRecordedOnce({ session, amount: 11000 }, 'order_mismatch', [productId]);
  });

  it('holds a saved order charged below its amount', async () => {
    const session = sessionId();
    await placeOrder(session);
    await expectRejected({ session, amount: 9000 }, 'order_mismatch');
  });

  it('records the saved order when the paid bumps differ from it', async () => {
    const bump = await createProduct({ price: 20 });
    const session = sessionId();
    await placeOrder(session);
    await expectRecordedOnce({ session, amount: 10000, bumps: [bump] }, 'order_mismatch', [productId]);
  });

  it('keeps rejecting a mismatch without this installation marker', async () => {
    const session = sessionId();
    await placeOrder(session);
    await expectRejected({ session, amount: 9000, own: false });
  });
});
