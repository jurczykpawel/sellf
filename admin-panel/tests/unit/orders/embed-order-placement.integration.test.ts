/**
 * The embedded checkout saves its order like the product page (Q): a pending row with the pricing snapshot before the
 * client secret, completion from that snapshot, and the coupon held for the order. Sessions opened before Q (no pending
 * row) still complete through the legacy branch. Real database; Stripe is a stub.
 * @see src/lib/orders/checkout-order.ts
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const stripe = vi.hoisted(() => ({ created: [] as Array<Record<string, unknown>> }));
const fakeStripe = {
  checkout: { sessions: {
    create: vi.fn(async (params: Record<string, unknown>) => {
      const id = `cs_test_q${crypto.randomUUID().replaceAll('-', '')}`;
      stripe.created.push({ id, ...params });
      return { id, client_secret: `${id}_secret_x`, livemode: false, expires_at: params.expires_at };
    }),
    retrieve: vi.fn(), expire: vi.fn(),
  } },
};

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => db) }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: vi.fn(async () => fakeStripe) }));
vi.mock('@/lib/stripe/tax-rate-manager', () => ({ getOrCreateStripeTaxRate: vi.fn(async () => 'txr_q'), resolveLocalSubscriptionTaxRateId: vi.fn() }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: vi.fn(async () => ({
  tax_mode: 'local', automatic_tax: { enabled: false }, tax_id_collection: { enabled: false }, billing_address_collection: 'auto',
  expires_hours: 24, collect_terms_of_service: false, paymentMethodMode: 'automatic', payment_method_types: ['card'],
})) }));

import { CheckoutService } from '@/lib/services/checkout';
import { ProductValidationService } from '@/lib/services/product-validation';
import { abandonPendingCheckoutSession } from '@/lib/stripe/checkout-expiration';

let productId: string, couponId: string, slug: string;
const email = () => `embed-q-${crypto.randomUUID()}@example.com`;

async function openEmbedded(buyer?: string, couponCode?: string) {
  const service = new CheckoutService();
  vi.spyOn(service, 'checkRateLimit').mockResolvedValue();
  return service.createCheckoutSession({ productId, ...(buyer ? { email: buyer } : {}), ...(couponCode ? { couponCode } : {}) },
    `https://seller.example/${slug}`, undefined, { embedSessionId: 'embed-q', attributionRef: 'embed-q', locale: 'pl' });
}
const lineSum = (sessionId: string) => (stripe.created.find(s => s.id === sessionId)!.line_items as Array<{ price_data: { unit_amount: number } }>)
  .reduce((sum, item) => sum + item.price_data.unit_amount, 0);
const complete = (sessionId: string, buyer: string, amount: number, coupon?: string) =>
  db.rpc('process_stripe_payment_completion_with_bump', { session_id_param: sessionId, product_id_param: productId,
    customer_email_param: buyer, amount_total: amount, currency_param: 'PLN', coupon_id_param: coupon });

beforeEach(async () => {
  vi.spyOn(ProductValidationService, 'validateEmail').mockResolvedValue(true);
  stripe.created.length = 0;
  slug = `embed-q-${crypto.randomUUID()}`;
  const product = await db.from('products').insert({ slug, name: 'Embedded Q course', price: 100, currency: 'PLN', is_active: true,
    embed_enabled: true, vat_exempt: true, price_includes_vat: true }).select('id').single();
  expect(product.error).toBeNull(); productId = product.data!.id;
  const coupon = await db.from('coupons').insert({ code: `EMBEDQ-${crypto.randomUUID().toUpperCase()}`, discount_type: 'percentage', discount_value: 10,
    usage_limit_global: 1, allowed_product_ids: [productId] }).select('id').single();
  expect(coupon.error).toBeNull(); couponId = coupon.data!.id;
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const table of ['coupon_redemptions', 'coupon_reservations']) await db.from(table).delete().eq('coupon_id', couponId);
  for (const table of ['user_product_access', 'guest_purchases', 'payment_transactions']) await db.from(table).delete().eq('product_id', productId);
  await db.from('coupons').delete().eq('id', couponId);
  await db.from('products').delete().eq('id', productId);
});

describe('embedded checkout order (Q)', () => {
  it('saves a pending order with its snapshot before the client secret and completes from it', async () => {
    const buyer = email();
    const session = await openEmbedded(buyer);
    expect(session.clientSecret).toBe(`${session.sessionId}_secret_x`);

    const order = await db.from('payment_transactions').select('id,status,pricing_snapshot_version,amount,customer_email,metadata')
      .eq('session_id', session.sessionId).single();
    expect(order.error).toBeNull();
    expect(order.data).toMatchObject({ status: 'pending', pricing_snapshot_version: 1, amount: lineSum(session.sessionId), customer_email: buyer,
      metadata: expect.objectContaining({ embed_session_id: 'embed-q', sf_attr_ref: 'embed-q' }) });
    const lines = await db.from('payment_line_items').select('item_type,discounted_total').eq('transaction_id', order.data!.id);
    expect(lines.data).toEqual([{ item_type: 'main_product', discounted_total: 100 }]);

    const completed = await complete(session.sessionId, buyer, lineSum(session.sessionId));
    expect(completed.error).toBeNull();
    expect(completed.data).toMatchObject({ success: true, pricing_source: 'snapshot' });
  });

  it('saves a guest without an email under the placeholder and completes with the email Stripe collected', async () => {
    const session = await openEmbedded();
    const saved = await db.from('payment_transactions').select('customer_email').eq('session_id', session.sessionId).single();
    expect(saved.data?.customer_email).toBe('pending@sellf.app');
    const buyer = email();
    expect((await complete(session.sessionId, buyer, 10000)).data).toMatchObject({ success: true, pricing_source: 'snapshot' });
    expect((await db.from('payment_transactions').select('customer_email').eq('session_id', session.sessionId).single()).data)
      .toEqual({ customer_email: buyer });
  });

  it('completes a session opened before Q (no pending order) through the legacy branch and grants access', async () => {
    const sessionId = `cs_test_legacy${crypto.randomUUID().replaceAll('-', '')}`;
    const buyer = email();
    const completed = await complete(sessionId, buyer, 10000);
    expect(completed.error).toBeNull();
    expect(completed.data).toMatchObject({ success: true, pricing_source: 'legacy' });
    expect((await db.from('guest_purchases').select('customer_email').eq('session_id', sessionId)).data).toEqual([{ customer_email: buyer }]);
  });

  it('holds the coupon for the open order and frees it once the session and its reservation expire', async () => {
    const first = email();
    const code = (await db.from('coupons').select('code').eq('id', couponId).single()).data!.code;
    const session = await openEmbedded(first, code);
    expect((await db.from('payment_transactions').select('coupon_id,amount').eq('session_id', session.sessionId).single()).data)
      .toEqual({ coupon_id: couponId, amount: 9000 });
    expect((await db.from('coupon_reservations').select('customer_email').eq('coupon_id', couponId)).data).toEqual([{ customer_email: first }]);

    // The only use is held: a second buyer is refused while the first session is open.
    await expect(openEmbedded(email(), code)).rejects.toMatchObject({ message: 'Code usage limit reached' });

    // Session expired (webhook) and the 15-minute reservation run out: the coupon is free again.
    expect(await abandonPendingCheckoutSession(db as never, session.sessionId)).toEqual({ success: true });
    await db.from('coupon_reservations').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('coupon_id', couponId);
    expect((await db.from('payment_transactions').select('status').eq('session_id', session.sessionId).single()).data).toEqual({ status: 'abandoned' });
    const second = await openEmbedded(email(), code);
    expect((await db.from('payment_transactions').select('coupon_id').eq('session_id', second.sessionId).single()).data).toEqual({ coupon_id: couponId });
    expect((await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data).toEqual({ current_usage_count: 0 });
  });
});
