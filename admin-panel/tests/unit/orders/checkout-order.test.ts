/**
 * One pricing and order placement for the product page (Elements) and the embedded checkout (Q).
 * Stripe and the order RPC are mocked; pricing and the session parameters run for real.
 * @see src/lib/orders/checkout-order.ts
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/stripe/tax-rate-manager', () => ({ getOrCreateStripeTaxRate: vi.fn(async () => 'txr_local') }));
vi.mock('@/lib/stripe/instance-marker', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe/instance-marker')>()),
  stripeInstanceMetadata: vi.fn(async () => ({ sellf_instance: 'instance-q' })),
}));

import { createCheckoutOrder, type CheckoutOrderInput } from '@/lib/orders/checkout-order';
import type { CheckoutConfig } from '@/lib/stripe/checkout-config';

const CONFIG = {
  tax_mode: 'local', automatic_tax: { enabled: false }, tax_id_collection: { enabled: false },
  billing_address_collection: 'auto', expires_hours: 24, collect_terms_of_service: false,
  paymentMethodMode: 'automatic', payment_method_types: ['card'],
} as unknown as CheckoutConfig;

const PRODUCT = { id: '11111111-1111-4111-8111-111111111111', slug: 'course', name: 'Course', description: null,
  currency: 'PLN', vat_rate: 23, price_includes_vat: true, vat_exempt: false, event_mode: false };
const BUMP = { product: { ...PRODUCT, id: '22222222-2222-4222-8222-222222222222', slug: 'addon', name: 'Add-on' },
  price: 30, orderBumpId: '33333333-3333-4333-8333-333333333333', accessDuration: 7 };
const COUPON = { id: '44444444-4444-4444-8444-444444444444', code: 'TEN', discount_type: 'percentage' as const,
  discount_value: 10, exclude_order_bumps: false, allowed_product_ids: [] };

const stripe = {
  checkout: { sessions: { create: vi.fn(), retrieve: vi.fn(), expire: vi.fn() } },
  paymentIntents: { retrieve: vi.fn() },
};
const rpc = vi.fn();
const update = vi.fn();
const dataClient = {
  rpc,
  from: () => {
    const q: Record<string, unknown> = {};
    Object.assign(q, { update: (v: unknown) => { update(v); return q; }, delete: () => q, eq: () => q,
      then: (resolve: (v: unknown) => void) => resolve({ error: null }) });
    return q;
  },
};

function input(overrides: Partial<CheckoutOrderInput> = {}): CheckoutOrderInput {
  return {
    uiMode: 'embedded_page', product: PRODUCT, unitPrice: 100, quantity: 1, bumps: [], coupon: null,
    email: 'buyer@example.com', userId: null, locale: 'pl', returnUrl: 'https://shop.example/return',
    attributionRef: 'embed-1', metadata: { product_slug: PRODUCT.slug, embed_session_id: 'embed-1' },
    checkoutConfig: CONFIG, paymentConfig: null, ...overrides,
  };
}

const open = (overrides: Partial<CheckoutOrderInput> = {}) =>
  createCheckoutOrder(stripe as never, dataClient as never, input(overrides));
const placeOrderCall = () => rpc.mock.calls.find(([name]) => name === 'place_order')?.[1];

beforeEach(() => {
  vi.clearAllMocks();
  stripe.checkout.sessions.create.mockImplementation(async (params: { expires_at?: number }) => ({
    id: 'cs_test_q', client_secret: 'cs_test_q_secret_x', livemode: false,
    expires_at: params.expires_at ?? Math.floor(Date.now() / 1000) + 86400,
  }));
  stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_test_q', status: 'open', payment_intent: null,
    metadata: { product_id: PRODUCT.id } });
  rpc.mockResolvedValue({ data: { success: true, transaction_id: 'tx-q', order_number: 1, amount: 10000 }, error: null });
});

describe('embedded checkout places the order like the product page', () => {
  it('saves a pending order whose lines match the session line items', async () => {
    const result = await open();
    expect(result).toMatchObject({ ok: true, clientSecret: 'cs_test_q_secret_x', sessionId: 'cs_test_q' });
    const params = stripe.checkout.sessions.create.mock.calls[0][0];
    const order = placeOrderCall();
    expect(order.p_order).toMatchObject({ payment_provider: 'stripe', status: 'pending', session_id: 'cs_test_q',
      product_id: PRODUCT.id, customer_email: 'buyer@example.com', amount: 10000, currency: 'PLN', coupon_id: null,
      expires_at: new Date(params.expires_at * 1000).toISOString() });
    expect(order.p_lines.map((line: { discounted_total: number }) => Math.round(line.discounted_total * 100)))
      .toEqual(params.line_items.map((item: { price_data: { unit_amount: number } }) => item.price_data.unit_amount));
  });

  it('keeps the embedded session settings', async () => {
    await open();
    const params = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(params).toMatchObject({ ui_mode: 'embedded_page', mode: 'payment', return_url: 'https://shop.example/return',
      redirect_on_completion: 'always', adaptive_pricing: { enabled: false }, customer_email: 'buyer@example.com',
      metadata: expect.objectContaining({ product_id: PRODUCT.id, product_slug: 'course', embed_session_id: 'embed-1',
        sf_attr_ref: 'embed-1', sellf_instance: 'instance-q', locale: 'pl' }) });
    expect(params.payment_intent_data.metadata).toEqual({ sellf_instance: 'instance-q' });
    expect(params.payment_intent_data.receipt_email).toBeUndefined();
  });

  it('keeps the full session metadata and receipt email on an Elements PaymentIntent', async () => {
    await open({ uiMode: 'elements', metadata: { nip: '5260250274' }, bumps: [BUMP], coupon: COUPON });
    const params = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.metadata).toMatchObject({ product_id: PRODUCT.id, email: 'buyer@example.com', nip: '5260250274',
      sellf_instance: 'instance-q', bump_product_id: BUMP.product.id, coupon_id: COUPON.id });
    expect(params.payment_intent_data).toEqual({ metadata: params.metadata, receipt_email: 'buyer@example.com' });
  });

  it('saves a guest without an email under the product page placeholder', async () => {
    await open({ email: null });
    expect(placeOrderCall().p_order.customer_email).toBe('pending@sellf.app');
    expect(stripe.checkout.sessions.create.mock.calls[0][0].customer_email).toBeUndefined();
  });

  it('expires the session and returns no client secret when the order cannot be saved', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'boom' } });
    const result = await open();
    expect(result).toMatchObject({ ok: false, status: 500 });
    expect(result).not.toHaveProperty('clientSecret');
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_test_q');
  });

  it('refuses a coupon that covers the full price before Stripe', async () => {
    const result = await open({ coupon: { ...COUPON, discount_value: 100 } });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('reports a coupon discount stopped at the Stripe minimum', async () => {
    const result = await open({ unitPrice: 2.5, coupon: { ...COUPON, discount_value: 90 } });
    expect(result).toMatchObject({ ok: true, minimumApplied: true });
  });

  it('saves the add-on binding and the coupon on the embedded order', async () => {
    await open({ bumps: [BUMP], coupon: COUPON });
    const order = placeOrderCall();
    expect(order.p_order).toMatchObject({ coupon_id: COUPON.id, amount: 11700,
      metadata: expect.objectContaining({ bump_product_ids_full: [BUMP.product.id], coupon_id: COUPON.id }) });
    expect(order.p_lines[1]).toMatchObject({ item_type: 'order_bump', order_bump_id: BUMP.orderBumpId,
      access_duration_override: 7, discounted_total: 27 });
  });
});

describe('direct session contract', () => {
  it.each(['elements', 'embedded_page'] as const)('preserves all %s fields', async uiMode => {
    await open({ uiMode, product: { ...PRODUCT, sales_mode: null } });
    const email = 'buyer@example.com';
    const metadata = { locale: 'pl', product_id: PRODUCT.id, product_name: 'Course', user_id: '', email,
      bump_product_ids: '', bump_product_id: '', bump_product_name: '', has_bump: '', bump_count: '0',
      coupon_code: '', coupon_id: '', has_coupon: 'false', coupon_discount: '', discount_amount: '0',
      custom_amount: '', is_pwyw: 'false', product_slug: 'course', embed_session_id: 'embed-1',
      sf_attr_ref: 'embed-1', sellf_instance: 'instance-q' };
    expect(stripe.checkout.sessions.create.mock.calls[0][0]).toStrictEqual({
      mode: 'payment', ui_mode: uiMode, return_url: 'https://shop.example/return', locale: 'pl',
      customer_email: email, client_reference_id: email, metadata, automatic_tax: { enabled: false },
      line_items: [{ price_data: { currency: 'pln', unit_amount: 10000, tax_behavior: 'inclusive',
        product_data: { name: 'Course', metadata: { product_id: PRODUCT.id } } }, quantity: 1, tax_rates: ['txr_local'] }],
      ...(uiMode === 'elements' ? { payment_intent_data: { metadata, receipt_email: email } } : {
        payment_intent_data: { metadata: { sellf_instance: 'instance-q' } }, redirect_on_completion: 'always',
        expires_at: expect.any(Number), tax_id_collection: { enabled: false }, billing_address_collection: 'auto',
        adaptive_pricing: { enabled: false },
      }),
    });
  });
});
