/**
 * Ordering again over the tab's own card session: what that session holds (seat, coupon use) is the buyer's own.
 * Real database and routes; Stripe is a stub.
 * @see src/lib/stripe/checkout-expiration.ts
 */
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const anon = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
const stripe = vi.hoisted(() => ({ sessions: new Map<string, Record<string, unknown>>(), down: false,
  user: null as null | { id: string; email: string } }));
const fakeStripe = { checkout: { sessions: {
  create: async (params: Record<string, unknown>) => {
    const id = `cs_test_w530p${crypto.randomUUID().replaceAll('-', '')}`;
    stripe.sessions.set(id, { id, status: 'open', payment_status: 'unpaid', ...params });
    return { id, client_secret: `${id}_secret_x`, livemode: false, expires_at: params.expires_at ?? Math.floor(Date.now() / 1000) + 3600 };
  },
  retrieve: async (id: string) => {
    const session = stripe.sessions.get(id);
    if (!session) throw Object.assign(new Error('No such session'), { code: 'resource_missing' });
    return session;
  },
  expire: async (id: string) => { stripe.sessions.get(id)!.status = 'expired'; return stripe.sessions.get(id); },
  update: vi.fn(), list: vi.fn(),
} } };

vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from: anon.from.bind(anon), rpc: anon.rpc.bind(anon),
  auth: { getUser: async () => ({ data: { user: stripe.user } }) } }) }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(),
  checkRateLimit: async () => true, checkRateLimitForIdentifier: async () => true, getRateLimitIdentifier: async () => 'w530p-test' }));
vi.mock('@/lib/security/identity-rate-limit', () => ({ checkIdentityRateLimit: async () => true }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
vi.mock('@/lib/orders/transfer-token', () => ({ createTransferTokenSigner: () => () => 'signed' }));
vi.mock('@/lib/orders/transfer-mail', () => ({ sendOrderNotice: vi.fn() }));
vi.mock('@/lib/orders/bank-transfer-service', () => ({ dispatchTransferEvent: vi.fn() }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => {
  if (stripe.down) throw new Error('Stripe is not configured');
  return fakeStripe;
} }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({
  tax_mode: 'local', automatic_tax: { enabled: false }, tax_id_collection: { enabled: false }, billing_address_collection: 'auto',
  expires_hours: 24, collect_terms_of_service: false, paymentMethodMode: 'automatic', payment_method_types: ['card'],
}) }));

import { POST as openCard } from '@/app/api/create-payment-intent/route';
import { POST as transfer } from '@/app/api/orders/bank-transfer/route';
import { POST as verifyCoupon } from '@/app/api/coupons/verify/route';
import { ProductValidationService } from '@/lib/services/product-validation';

let productId: string, sessionId: string | undefined, couponId: string | undefined, bankConfig: Record<string, unknown>;

const request = (path: string, body: unknown) => new NextRequest(`http://localhost${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function card(email: string, extra: Record<string, unknown> = {}) {
  const response = await openCard(request('/api/create-payment-intent', { productId, email, sessionId, ...extra }));
  return { status: response.status, body: await response.json() as { clientSecret: string; bindingToken: string; code?: string } };
}
const pairOf = ({ body }: Awaited<ReturnType<typeof card>>) => ({ clientSecret: body.clientSecret, bindingToken: body.bindingToken });
async function order(email: string, extra: Record<string, unknown>) {
  const response = await transfer(request('/api/orders/bank-transfer', { productId, email, sessionId, termsAccepted: true,
    captchaToken: 'solved', moduleValues: { buyer: { type: 'person', first_name: 'Anna', last_name: 'Seat', email } }, ...extra }));
  return { status: response.status, body: await response.json() as { code?: string; error?: string } };
}
const orders = async () => (await db.from('payment_transactions').select('status').eq('product_id', productId).throwOnError())
  .data!.map(row => row.status).sort();
const heldSeats = async () => (await db.from('seat_reservations').select('id').eq('session_id', sessionId!).eq('status', 'held').throwOnError()).data!.length;

async function createProduct(extra: Record<string, unknown> = {}) {
  productId = (await db.from('products').insert({ slug: `card-release-${crypto.randomUUID()}`, name: 'Card release', price: 100, currency: 'PLN',
    is_active: true, vat_exempt: true, price_includes_vat: true,
    checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] }, ...extra })
    .select('id').single().throwOnError()).data!.id;
}
async function lastSeatEvent() {
  await createProduct({ event_mode: true });
  sessionId = (await db.from('product_sessions').insert({ product_id: productId, starts_at: '2099-06-01T12:00:00Z', capacity: 1, title: 'June' })
    .select('id').single().throwOnError()).data!.id;
  await db.from('product_price_tiers').insert({ session_id: sessionId, label: 'Regular', price: 100, sort: 0 }).throwOnError();
}
/** A code with one use, held by the card session as "Pay" holds it. */
async function lastUseCoupon(clientSecret: () => Promise<string>) {
  const code = `W530P-${crypto.randomUUID().toUpperCase()}`;
  couponId = (await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 10, usage_limit_global: 1,
    allowed_product_ids: [productId] }).select('id').single().throwOnError()).data!.id;
  const session = (await clientSecret()).split('_secret_')[0];
  await db.from('coupon_reservations').insert({ session_id: session, coupon_id: couponId, product_id: productId,
    expires_at: new Date(Date.now() + 600_000).toISOString() }).throwOnError();
  return { code, session };
}
const address = () => `card-release-${crypto.randomUUID()}@example.com`;

beforeEach(async () => {
  vi.spyOn(ProductValidationService, 'validateEmail').mockResolvedValue(true);
  stripe.down = false; stripe.user = null; stripe.sessions.clear(); sessionId = couponId = undefined;
  bankConfig = (await db.from('bank_transfer_config').select('*').single().throwOnError()).data!;
  await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: 'Test shop',
    bank_account_number: 'PL61109010140000071219812874' }).eq('id', bankConfig.id as string).throwOnError();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.from('coupon_reservations').delete().eq('product_id', productId);
  await db.from('payment_transactions').delete().eq('product_id', productId);
  if (couponId) await db.from('coupons').delete().eq('id', couponId);
  await db.from('product_sessions').delete().eq('product_id', productId);
  await db.from('products').delete().eq('id', productId);
  await db.from('bank_transfer_config').upsert(bankConfig).throwOnError();
});

describe('a session Stripe no longer knows', () => {
  it('frees the last seat for the transfer that replaces it', async () => {
    await lastSeatEvent();
    const email = address();
    const pair = pairOf(await card(email));
    expect(await heldSeats()).toBe(1);
    stripe.sessions.clear();
    expect((await order(email, { cardSession: pair })).status).toBe(200);
    expect(await orders()).toEqual(['abandoned', 'awaiting_payment']);
    expect(await heldSeats()).toBe(1);
  });

  it.each(['clientSecret', 'ownSession'])('frees the last seat for the card session that replaces it (%s)', async shape => {
    await lastSeatEvent();
    const email = address();
    const pair = pairOf(await card(email));
    stripe.sessions.clear();
    const next = await card(email, shape === 'ownSession' ? { ownSession: pair } : pair);
    expect(next.status).toBe(200);
    expect(await orders()).toEqual(['abandoned', 'pending']);
    expect(await heldSeats()).toBe(1);
  });
});

describe('a code with one use held by the own card session', () => {
  it('goes to the transfer that replaces the unpaid session', async () => {
    await createProduct();
    const email = address();
    const opened = await card(email);
    const { code } = await lastUseCoupon(async () => opened.body.clientSecret);
    expect((await order(email, { cardSession: pairOf(opened), couponCode: code })).status).toBe(200);
    expect(await orders()).toEqual(['abandoned', 'awaiting_payment']);
  });

  it('leads to the payment check while the card payment waits for the bank', async () => {
    await createProduct();
    const email = address();
    const opened = await card(email);
    const { code, session } = await lastUseCoupon(async () => opened.body.clientSecret);
    stripe.sessions.get(session)!.payment_intent = { status: 'requires_action' };
    expect(await order(email, { cardSession: pairOf(opened), couponCode: code })).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION' } });
    expect(await orders()).toEqual(['pending']);
  });

  it.each([false, true])('is still valid for its buyer on the coupon check (signed in since: %s)', async signedIn => {
    await createProduct();
    const email = address();
    const opened = await card(email);
    const { code } = await lastUseCoupon(async () => opened.body.clientSecret);
    if (signedIn) stripe.user = { id: crypto.randomUUID(), email };
    const response = await verifyCoupon(request('/api/coupons/verify', { code, productId, email, ...pairOf(opened) }));
    expect(await response.json()).toMatchObject({ valid: true });
  });
});

describe('Stripe out of reach', () => {
  it('answers 503 and places no transfer order', async () => {
    await createProduct();
    const email = address();
    const pair = pairOf(await card(email));
    stripe.down = true;
    expect((await order(email, { cardSession: pair })).status).toBe(503);
    expect(await orders()).toEqual(['pending']);
  });
});
