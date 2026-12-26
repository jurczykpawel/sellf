/**
 * The seller turns Managed Payments off while a buyer is paying (MP7): no new session, and the started payment still
 * ends with a saved order and access. Real database, routes and fulfilment; Stripe is a stub.
 * Refunds and disputes after the switch: tests/unit/payment/managed-events.integration.test.ts.
 */
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const stripe = vi.hoisted(() => ({ session: null as Record<string, unknown> | null, create: vi.fn() }));
const guest = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => guest) }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(),
  checkRateLimit: async () => true, getRateLimitIdentifier: async () => 'mp7-test', checkRateLimitForIdentifier: async () => true }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: () => 't=1,v1=signature' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn, unstable_noStore: vi.fn() }));
vi.mock('@/lib/stripe/server', () => ({
  verifyWebhookSignature: JSON.parse,
  getStripeServer: async () => ({
    checkout: { sessions: { create: stripe.create, retrieve: async () => stripe.session, list: async () => ({ data: [stripe.session] }),
      listLineItems: async () => ({ data: [] }) } },
    paymentIntents: { retrieve: async () => ({ id: stripe.session!.payment_intent, status: 'succeeded',
      metadata: stripe.session!.metadata, managed_payments: { enabled: true }, amount: 10000, currency: 'pln' }) },
    disputes: { list: async () => ({ data: [] }) }, charges: { retrieve: vi.fn() }, refunds: { retrieve: vi.fn() },
  }),
}));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: vi.fn(async () => ({
  tax_mode: 'local', automatic_tax: { enabled: false }, tax_id_collection: { enabled: true }, billing_address_collection: 'required',
  expires_hours: 24, collect_terms_of_service: false, paymentMethodMode: 'automatic', payment_method_types: ['card'],
})) }));

import { POST as embedSession } from '@/app/api/embed/checkout-session/route';
import { POST as pageSession } from '@/app/api/create-payment-intent/route';
import { POST as webhook } from '@/app/api/webhooks/stripe/route';
import { ProductValidationService } from '@/lib/services/product-validation';
import { verifyPaymentSession } from '@/lib/payment/verify-payment';

const ORIGIN = 'https://seller.mp7.example';
const DISABLED_PL = 'Płatności za ten produkt są tymczasowo wyłączone. Spróbuj ponownie później.';
const sellerId = crypto.randomUUID();
let productId: string, slug: string;
let previous: { id: string; managed_payments_enabled: boolean; checkout_collect_terms: boolean | null };
const email = () => `mp7-${crypto.randomUUID()}@example.com`;
const buyers: string[] = [];

const shop = async (on: boolean) =>
  expect((await db.from('shop_config').update({ managed_payments_enabled: on, checkout_collect_terms: false }).eq('id', previous.id)).error).toBeNull();

const request = (path: string, body: unknown) => new NextRequest('http://localhost' + path, { method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(path.startsWith('/api/embed') ? { Origin: ORIGIN } : {}) }, body: JSON.stringify(body) });
const embed = async () => {
  const response = await embedSession(request('/api/embed/checkout-session', { productSlug: slug, locale: 'pl', email: email() }));
  return { status: response.status, body: await response.json() };
};
const page = async (body: Record<string, unknown> = {}) => {
  const response = await pageSession(request('/api/create-payment-intent', { productId, locale: 'pl', ...body }));
  return { status: response.status, body: await response.json() };
};
const post = async (type: string, object: unknown) =>
  (await webhook(request('/api/webhooks/stripe', { id: crypto.randomUUID(), type, data: { object } }))).status;

beforeEach(async () => {
  vi.stubEnv('SITE_URL', 'https://sellf.mp7.example');
  for (const key of ['CLOUDFLARE_TURNSTILE_SITE_KEY', 'NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY', 'CLOUDFLARE_TURNSTILE_SECRET_KEY', 'ALTCHA_HMAC_KEY']) {
    vi.stubEnv(key, undefined);
  }
  vi.spyOn(ProductValidationService, 'validateEmail').mockResolvedValue(true);
  stripe.create.mockReset().mockImplementation(async (params: Record<string, unknown>) => {
    const key = crypto.randomUUID().replaceAll('-', '');
    stripe.session = { id: 'cs_test_' + key, mode: 'payment', status: 'open', payment_status: 'unpaid', currency: 'pln',
      amount_total: 10000, amount_subtotal: 10000, payment_intent: 'pi_' + key, metadata: params.metadata,
      managed_payments: { enabled: true }, total_details: { amount_tax: 1870 }, automatic_tax: { enabled: false } };
    return { ...stripe.session, client_secret: `cs_test_${key}_secret_x`, livemode: false, expires_at: params.expires_at };
  });
  expect((await db.auth.admin.createUser({ id: sellerId, email: email(), email_confirm: true })).error).toBeNull();
  expect((await db.from('seller_embed_settings').upsert({ seller_id: sellerId, allowed_embed_origins: [ORIGIN] })).error).toBeNull();
  previous = (await db.from('shop_config').select('id,managed_payments_enabled,checkout_collect_terms').single()).data!;
  await shop(true);
  slug = `mp7-${crypto.randomUUID()}`;
  const made = await db.from('products').insert({ slug, name: 'MP7 course', price: 100, currency: 'PLN', is_active: true,
    embed_enabled: true, seller_id: sellerId, vat_exempt: true, price_includes_vat: true }).select('id').single();
  expect(made.error).toBeNull();
  productId = made.data!.id;
  expect((await db.from('products').update({ sales_mode: 'managed', stripe_tax_code: 'txcd_20060258' }).eq('id', productId)).error).toBeNull();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  const { id, ...settings } = previous;
  expect((await db.from('shop_config').update(settings).eq('id', id)).error).toBeNull();
  for (const table of ['user_product_access', 'guest_purchases', 'payment_transactions', 'embed_checkout_log']) await db.from(table).delete().eq('product_id', productId);
  await db.from('products').delete().eq('id', productId);
  await db.from('seller_embed_settings').delete().eq('seller_id', sellerId);
  for (const userId of buyers.splice(0)) await db.auth.admin.deleteUser(userId);
  await db.auth.admin.deleteUser(sellerId);
});

/** The buyer pays the session opened while the mode was on. */
function pay(buyer: string) {
  stripe.session = { ...stripe.session, status: 'complete', payment_status: 'paid', customer_details: { email: buyer, address: { country: 'PL' } } };
  return stripe.session;
}
const order = async () => (await db.from('payment_transactions').select('sales_mode,status').eq('product_id', productId).single()).data;
const guestPurchases = async () => (await db.from('guest_purchases').select('customer_email').eq('product_id', productId)).data;

describe('turning Managed Payments off', () => {
  it('(a) refuses a new session and keeps the payment in an open frame', async () => {
    const opened = await page();
    expect(opened.status).toBe(200);
    await shop(false);
    const refused = { status: 422, body: { code: 'MANAGED_PAYMENTS_DISABLED', error: DISABLED_PL } };
    expect(await page()).toMatchObject(refused);
    expect(await page({ clientSecret: opened.body.clientSecret, bindingToken: opened.body.bindingToken })).toMatchObject(refused);
    expect(await embed()).toMatchObject(refused);
    expect(stripe.create).toHaveBeenCalledTimes(1);

    const buyer = email();
    expect(await post('checkout.session.completed', pay(buyer))).toBe(200);
    expect(await order()).toEqual({ sales_mode: 'managed', status: 'completed' });
    expect(await guestPurchases()).toEqual([{ customer_email: buyer }]);
  });

  it.each(['payment_intent.succeeded', 'checkout.session.completed', 'status page'])(
    '(b) settles a payment made before the switch, when %s arrives after it', async first => {
      expect((await embed()).status).toBe(200);
      const buyer = email();
      const user = (await db.auth.admin.createUser({ email: buyer, email_confirm: true })).data.user!;
      buyers.push(user.id);
      const session = pay(buyer);
      await shop(false);
      if (first === 'status page') expect((await verifyPaymentSession(session.id as string, user)).access_granted).toBe(true);
      else expect(await post(first, first === 'payment_intent.succeeded' ? { id: session.payment_intent, status: 'succeeded',
        metadata: session.metadata, managed_payments: { enabled: true }, amount: 10000, currency: 'pln' } : session)).toBe(200);
      expect(await post('checkout.session.completed', session)).toBe(200);
      expect(await order()).toEqual({ sales_mode: 'managed', status: 'completed' });
      const access = (await db.from('user_product_access').select('product_id').eq('product_id', productId)).data;
      const pending = await guestPurchases();
      expect(access!.length + pending!.length).toBe(1);
    });
});
