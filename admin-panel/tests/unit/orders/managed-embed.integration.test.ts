/**
 * The embed loader's API selling a product in the Managed Payments mode, and the one-time offer across modes.
 * Real database and route; Stripe is a stub. The shop switch is turned on per test and restored.
 * @see docs/agents/features/order-placement-and-checkout.md ("Tryb płatności")
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const stripe = vi.hoisted(() => ({ created: [] as Array<Record<string, unknown>>, terms: false }));
const sessions = vi.hoisted(() => ({
  create: vi.fn(), list: vi.fn(), retrieve: vi.fn(), expire: vi.fn(), listLineItems: vi.fn(),
}));
const fakeStripe = { checkout: { sessions }, paymentIntents: { retrieve: vi.fn() } };

const guest = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => guest) }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(),
  checkRateLimit: async () => true, getRateLimitIdentifier: async () => 'mp6-test', checkRateLimitForIdentifier: async () => true }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: vi.fn(async () => fakeStripe) }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: vi.fn(async () => ({
  tax_mode: 'local', automatic_tax: { enabled: false }, tax_id_collection: { enabled: true }, billing_address_collection: 'required',
  expires_hours: 24, collect_terms_of_service: stripe.terms, paymentMethodMode: 'automatic', payment_method_types: ['card'],
})) }));
vi.mock('@/lib/services/fulfill-paid-order', () => ({ fulfillStripeOrder: vi.fn() }));

import { POST } from '@/app/api/embed/checkout-session/route';
import { ProductValidationService } from '@/lib/services/product-validation';
import { verifyPaymentSession } from '@/lib/payment/verify-payment';
import { createCheckoutOrder, verifyCheckoutCoupon } from '@/lib/orders/checkout-order';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';
import { createAdminClient } from '@/lib/supabase/admin';
import type Stripe from 'stripe';

const ORIGIN = 'https://seller.mp6.example';
const sellerId = crypto.randomUUID();
let productId: string, slug: string;
let previous: { id: string; managed_payments_enabled: boolean; checkout_collect_terms: boolean | null };
const extraProducts: string[] = [];
const coupons: string[] = [];
const email = () => `mp6-${crypto.randomUUID()}@example.com`;

async function makeProduct(values: Record<string, unknown> = {}, managed = true) {
  const s = `mp6-${crypto.randomUUID()}`;
  const { data, error } = await db.from('products').insert({ slug: s, name: 'MP6 course', price: 100, currency: 'PLN', is_active: true,
    embed_enabled: true, seller_id: sellerId, vat_exempt: true, price_includes_vat: true, ...values }).select('id').single();
  expect(error).toBeNull();
  extraProducts.push(data!.id);
  if (managed) expect((await db.from('products').update({ sales_mode: 'managed', stripe_tax_code: 'txcd_20060258' }).eq('id', data!.id)).error).toBeNull();
  return { id: data!.id as string, slug: s };
}
async function embed(body: Record<string, unknown> = {}, origin = ORIGIN) {
  const response = await POST(new Request('http://localhost/api/embed/checkout-session', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ productSlug: slug, locale: 'pl', ...body }) }));
  return { status: response.status, body: await response.json() };
}
async function makeCoupon(values: Record<string, unknown> = {}) {
  const code = `MP6-${crypto.randomUUID().slice(0, 13).toUpperCase()}`;
  const { data, error } = await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 10,
    allowed_product_ids: [productId], ...values }).select('id').single();
  expect(error).toBeNull();
  coupons.push(data!.id);
  return { id: data!.id as string, code };
}
const reservations = async (couponId: string) => (await db.from('coupon_reservations').select('customer_email').eq('coupon_id', couponId)).data;
const orders = async (id = productId) => (await db.from('payment_transactions').select('sales_mode,amount,coupon_id,session_id,status').eq('product_id', id)).data!;

beforeEach(async () => {
  vi.stubEnv('SITE_URL', 'https://sellf.mp6.example');
  for (const key of ['CLOUDFLARE_TURNSTILE_SITE_KEY', 'NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY', 'CLOUDFLARE_TURNSTILE_SECRET_KEY', 'ALTCHA_HMAC_KEY']) {
    vi.stubEnv(key, undefined);
  }
  vi.spyOn(ProductValidationService, 'validateEmail').mockResolvedValue(true);
  stripe.created.length = 0;
  stripe.terms = false;
  sessions.create.mockReset().mockImplementation(async (params: Record<string, unknown>) => {
    const id = `cs_test_mp6${crypto.randomUUID().replaceAll('-', '')}`;
    stripe.created.push({ id, ...params });
    return { id, client_secret: `${id}_secret_x`, livemode: false, expires_at: params.expires_at };
  });
  expect((await db.auth.admin.createUser({ id: sellerId, email: email(), email_confirm: true })).error).toBeNull();
  expect((await db.from('seller_embed_settings').upsert({ seller_id: sellerId, allowed_embed_origins: [ORIGIN] })).error).toBeNull();
  previous = (await db.from('shop_config').select('id,managed_payments_enabled,checkout_collect_terms').single()).data!;
  expect((await db.from('shop_config').update({ managed_payments_enabled: true, checkout_collect_terms: false }).eq('id', previous.id)).error).toBeNull();
  ({ id: productId, slug } = await makeProduct());
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  const { id, ...settings } = previous;
  expect((await db.from('shop_config').update(settings).eq('id', id)).error).toBeNull();
  for (const couponId of coupons) for (const table of ['coupon_redemptions', 'coupon_reservations']) await db.from(table).delete().eq('coupon_id', couponId);
  await db.from('coupons').delete().in('source_transaction_id', (await db.from('payment_transactions').select('id').in('product_id', extraProducts)).data!.map(r => r.id));
  for (const table of ['user_product_access', 'guest_purchases', 'payment_transactions']) await db.from(table).delete().in('product_id', extraProducts);
  await db.from('oto_offers').delete().in('source_product_id', extraProducts);
  await db.from('coupons').delete().in('id', coupons.splice(0));
  await db.from('embed_checkout_log').delete().in('product_id', extraProducts);
  await db.from('bundle_items').delete().in('bundle_product_id', extraProducts);
  await db.from('products').delete().in('id', extraProducts.splice(0));
  await db.from('seller_embed_settings').delete().eq('seller_id', sellerId);
  await db.auth.admin.deleteUser(sellerId);
});

describe('embedding a Managed Payments product', () => {
  it('opens the Stripe embedded page from an allowed domain and saves the order like any sale', async () => {
    const attribution = { last: { utm_source: 'mp6' } };
    const { status, body } = await embed({ attribution });
    expect(status).toBe(200);
    expect(body).toMatchObject({ kind: 'paid', clientSecret: expect.stringContaining('_secret_') });
    expect(stripe.created).toMatchObject([{ managed_payments: { enabled: true }, ui_mode: 'embedded_page', locale: 'pl',
      return_url: expect.stringContaining(`/pl/p/${slug}/payment-status`), line_items: [{ price_data: { unit_amount: 10000 } }] }]);
    expect(await orders()).toEqual([expect.objectContaining({ sales_mode: 'managed', amount: 10000, status: 'pending', session_id: body.sessionId })]);
  });

  it('refuses a domain outside the list without touching Stripe', async () => {
    expect((await embed({}, 'https://stranger.example')).status).toBe(403);
    expect(stripe.created).toHaveLength(0);
    expect(await orders()).toEqual([]);
  });

  const field = (required: boolean) => ({ custom_checkout_fields: [{ id: 'nick', type: 'text', label: 'Nick', required, max_length: 50 }] });
  it.each([
    ['a required field', field(true)],
    ['a required phone number', { checkout_profile: { v: 1, modules: [{ id: 'phone', required: true }] } }],
  ])('sends a buyer of a product with %s to the product page', async (_name, values) => {
    ({ id: productId, slug } = await makeProduct(values));
    const { status, body } = await embed({ locale: 'en' });
    expect(status).toBe(422);
    expect(body).toMatchObject({ code: 'STANDARD_CHECKOUT_REQUIRED', productUrl: `https://sellf.mp6.example/en/p/${slug}` });
    expect(stripe.created).toHaveLength(0);
    expect(await orders()).toEqual([]);
  });

  it('sends a buyer to the product page when the terms have to be accepted', async () => {
    expect((await db.from('shop_config').update({ checkout_collect_terms: true }).eq('id', previous.id)).error).toBeNull();
    expect((await embed()).body).toMatchObject({ code: 'STANDARD_CHECKOUT_REQUIRED', productUrl: `https://sellf.mp6.example/pl/p/${slug}` });
    expect(stripe.created).toHaveLength(0);
  });

  it.each([
    ['an optional field in the new mode', field(false), true],
    ['a required field in a direct sale', field(true), false],
  ])('keeps selling in place with %s', async (_name, values, managed) => {
    ({ id: productId, slug } = await makeProduct(values, managed));
    expect((await embed()).body).toMatchObject({ kind: 'paid' });
    expect(stripe.created).toHaveLength(1);
  });
});

describe('coupon in the embed', () => {
  it('holds a limited code for the session and refuses the next buyer', async () => {
    const coupon = await makeCoupon({ usage_limit_global: 1 });
    const buyer = email();
    expect((await embed({ email: buyer, couponCode: coupon.code })).status).toBe(200);
    expect(await orders()).toEqual([expect.objectContaining({ sales_mode: 'managed', amount: 9000, coupon_id: coupon.id })]);
    expect(await reservations(coupon.id)).toHaveLength(1);
    const second = await embed({ email: email(), couponCode: coupon.code });
    expect(second).toMatchObject({ status: 400, body: { code: 'COUPON_REJECTED' } });
    expect(stripe.created).toHaveLength(1);
  });

  it('stops the discount at the minimum charge and says so', async () => {
    const coupon = await makeCoupon({ discount_type: 'fixed', discount_value: 99.5, currency: 'PLN' });
    const { body } = await embed({ couponCode: coupon.code });
    expect(body).toMatchObject({ kind: 'paid', minimumApplied: true, minimumAmount: 2 });
    expect(await orders()).toEqual([expect.objectContaining({ amount: 200 })]);
  });

  it('refuses the mode before the code is reserved', async () => {
    const coupon = await makeCoupon({ usage_limit_global: 1 });
    expect((await db.from('shop_config').update({ managed_payments_enabled: false }).eq('id', previous.id)).error).toBeNull();
    expect(await embed({ email: email(), couponCode: coupon.code })).toMatchObject({ status: 422, body: { code: 'MANAGED_PAYMENTS_DISABLED' } });
    expect(await reservations(coupon.id)).toEqual([]);
    expect(stripe.created).toHaveLength(0);
  });
});

describe('one-time offer across payment modes', () => {
  it.each([
    ['a direct sale', 'the new mode', false, true],
    ['the new mode', 'a direct sale', true, false],
    ['a bundle in the new mode', 'a direct sale', true, false],
  ])('from %s opens a new order in %s with the offer code and deadline', async (name, _to, sourceManaged, targetManaged) => {
    const bundle = name.startsWith('a bundle');
    const source = await makeProduct(bundle ? { is_bundle: true } : {}, sourceManaged);
    if (bundle) {
      const component = await makeProduct({}, false);
      expect((await db.from('bundle_items').insert({ bundle_product_id: source.id, component_product_id: component.id })).error).toBeNull();
    }
    const target = await makeProduct({}, targetManaged);
    expect((await db.from('oto_offers').insert({ source_product_id: source.id, oto_product_id: target.id,
      discount_type: 'percentage', discount_value: 20, duration_minutes: 15 })).error).toBeNull();

    const buyer = email();
    ({ id: productId, slug } = source);
    const first = await embed({ email: buyer });
    expect(first.status).toBe(200);
    const created = stripe.created[0];
    const session = { id: first.body.sessionId, mode: 'payment', status: 'complete', payment_status: 'paid', currency: 'pln',
      amount_total: 10000, amount_subtotal: 10000, metadata: created.metadata, payment_intent: null, customer_email: buyer,
      customer_details: { email: buyer }, created: Math.floor(Date.now() / 1000),
      ...(sourceManaged ? { managed_payments: { enabled: true } } : {}) };
    sessions.retrieve.mockResolvedValue(session);
    const paid = await verifyPaymentSession(first.body.sessionId, null);
    expect(paid.oto_info).toMatchObject({ has_oto: true, oto_product_slug: target.slug, coupon_code: expect.any(String),
      expires_at: expect.any(String) });

    // The offer is a second order in the target product's own mode, with the discount of the offer.
    const data = createAdminClient();
    const verified = await verifyCheckoutCoupon(data, { code: paid.oto_info!.coupon_code!, productId: target.id, email: buyer, currency: 'PLN' });
    expect(verified.ok).toBe(true);
    const product = (await db.from('products').select('*').eq('id', target.id).single()).data!;
    const second = await createCheckoutOrder(fakeStripe as unknown as Stripe, data, { uiMode: 'elements', product, unitPrice: 100,
      quantity: 1, bumps: [], coupon: verified.ok ? verified.coupon : null, email: buyer, userId: null, locale: 'pl',
      returnUrl: 'https://sellf.mp6.example/return', checkoutConfig: await getCheckoutConfig(), paymentConfig: null });
    expect(second.ok).toBe(true);
    expect(stripe.created[1].managed_payments).toEqual(targetManaged ? { enabled: true } : undefined);
    expect(await orders(target.id)).toEqual([expect.objectContaining({ sales_mode: targetManaged ? 'managed' : 'direct', amount: 8000 })]);
    expect(await orders(source.id)).toEqual([expect.objectContaining({ sales_mode: sourceManaged ? 'managed' : 'direct', status: 'completed' })]);
  });

  it('gives no offer code to another e-mail', async () => {
    const source = await makeProduct(), target = await makeProduct({}, false);
    expect((await db.from('oto_offers').insert({ source_product_id: source.id, oto_product_id: target.id,
      discount_type: 'percentage', discount_value: 20, duration_minutes: 15 })).error).toBeNull();
    const made = await db.rpc('generate_oto_coupon', { source_product_id_param: source.id, customer_email_param: email() });
    expect(made.error).toBeNull();
    const verified = await verifyCheckoutCoupon(createAdminClient(),
      { code: (made.data as { coupon_code: string }).coupon_code, productId: target.id, email: email(), currency: 'PLN' });
    expect(verified.ok).toBe(false);
  });
});
