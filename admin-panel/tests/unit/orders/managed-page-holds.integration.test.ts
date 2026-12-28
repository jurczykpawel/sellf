/**
 * Managed Payments on the product page holds a limited code and the last sale unit when the Stripe frame opens,
 * as the embed does: there is no "Pay" step on our side. Two tabs, real database; Stripe is a stub.
 * @see src/app/api/create-payment-intent/route.ts
 */
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const sessions = vi.hoisted(() => new Map<string, Record<string, unknown>>());
const fakeStripe = { checkout: { sessions: {
  create: vi.fn(async (params: Record<string, unknown>) => {
    const id = `cs_test_mp5${crypto.randomUUID().replaceAll('-', '')}`;
    sessions.set(id, { id, status: 'open', ...params });
    return { id, client_secret: `${id}_secret_x`, livemode: false, expires_at: params.expires_at };
  }),
  retrieve: vi.fn(async (id: string) => sessions.get(id)),
  expire: vi.fn(async (id: string) => { sessions.get(id)!.status = 'expired'; return sessions.get(id); }),
  update: vi.fn(), list: vi.fn(),
} } };

const guest = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => guest) }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(),
  checkRateLimit: async () => true, checkRateLimitForIdentifier: async () => true, getRateLimitIdentifier: async () => 'mp5-test' }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: vi.fn(async () => fakeStripe) }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: vi.fn(async () => ({
  tax_mode: 'local', automatic_tax: { enabled: false }, tax_id_collection: { enabled: false }, billing_address_collection: 'auto',
  expires_hours: 24, collect_terms_of_service: false, paymentMethodMode: 'automatic', payment_method_types: ['card'],
})) }));

import { POST } from '@/app/api/create-payment-intent/route';
import { ProductValidationService } from '@/lib/services/product-validation';

let productId: string, couponId: string | null, previous: { managed_payments_enabled: boolean };
const email = () => `mp5-${crypto.randomUUID()}@example.com`;

async function open(body: Record<string, unknown>) {
  const response = await POST(new NextRequest('http://localhost/api/create-payment-intent', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId, ...body }),
  }));
  return { status: response.status, body: await response.json() as { clientSecret?: string; bindingToken?: string; error?: string; code?: string } };
}
const holds = async () => (await db.from('coupon_reservations').select('session_id').eq('product_id', productId)).data!.length;

async function createProduct(extra: Record<string, unknown>) {
  const slug = `mp5-holds-${crypto.randomUUID()}`;
  const product = await db.from('products').insert({ slug, name: 'MP5 holds', price: 100, currency: 'PLN', is_active: true,
    vat_exempt: true, price_includes_vat: true, ...extra }).select('id').single();
  expect(product.error).toBeNull();
  productId = product.data!.id;
  const switched = await db.from('products').update({ sales_mode: 'managed', stripe_tax_code: 'txcd_20060158' }).eq('id', productId);
  expect(switched.error).toBeNull();
}

beforeEach(async () => {
  vi.spyOn(ProductValidationService, 'validateEmail').mockResolvedValue(true);
  couponId = null;
  previous = (await db.from('shop_config').select('managed_payments_enabled').single()).data!;
  await db.from('shop_config').update({ managed_payments_enabled: true }).not('id', 'is', null);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.from('coupon_reservations').delete().eq('product_id', productId);
  await db.from('payment_transactions').delete().eq('product_id', productId);
  if (couponId) await db.from('coupons').delete().eq('id', couponId);
  await db.from('products').delete().eq('id', productId);
  await db.from('shop_config').update(previous).not('id', 'is', null);
});

describe('limited offers in two tabs', () => {
  it('gives a code with one use to one tab, and back to its buyer on reopening', async () => {
    await createProduct({});
    const code = `MP5-${crypto.randomUUID().toUpperCase()}`;
    const coupon = await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 10,
      usage_limit_global: 1, allowed_product_ids: [productId] }).select('id').single();
    expect(coupon.error).toBeNull();
    couponId = coupon.data!.id;
    const first = await open({ email: email(), couponCode: code });
    expect(first.body.clientSecret).toBeTruthy();
    expect(await holds()).toBe(1);
    const second = await open({ email: email(), couponCode: code });
    expect(second.status).toBe(400);
    expect(second.body.clientSecret).toBeUndefined();
    // The first tab goes back and reopens: its old session is closed, its own hold does not block it.
    const again = await open({ email: email(), couponCode: code, clientSecret: first.body.clientSecret, bindingToken: first.body.bindingToken });
    expect(again.body.clientSecret).toBeTruthy();
    expect([...sessions.values()].filter(s => s.status === 'open')).toHaveLength(1);
    expect(await holds()).toBe(1);
  });

  it('sells the last sale unit to one tab only', async () => {
    await createProduct({ sale_price: 80, sale_quantity_limit: 1 });
    const first = await open({ email: email() });
    expect(first.body.clientSecret).toBeTruthy();
    const second = await open({ email: email() });
    expect(second.status).toBe(409);
    expect(second.body.clientSecret).toBeUndefined();
    expect(await holds()).toBe(1);
  });
});
