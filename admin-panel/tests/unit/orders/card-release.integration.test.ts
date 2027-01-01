/**
 * Ordering again over the tab's own card session: what that session holds (seat, coupon use) is the buyer's own.
 * Real database and routes; Stripe is a stub.
 * @see src/lib/stripe/checkout-expiration.ts
 */
import { execFileSync, spawn } from 'node:child_process';
import { AuthRetryableFetchError, AuthSessionMissingError, createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const anon = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
const stripe = vi.hoisted(() => ({ sessions: new Map<string, Record<string, unknown>>(), down: false,
  authError: null as Error | null, user: null as null | { id: string; email: string },
  /** One-shot stops of a request, in the order it reaches them. */
  stops: { afterAccessCheck: [], afterClaim: [], beforeExpire: [], beforeCreate: [], beforePlace: [], afterPlace: [], afterHold: [], beforeFreeGrant: [] } as Record<string, (() => Promise<void>)[]>,
  /** Saves the next order over a connection of its own (its COMMIT can wait). */
  saveOver: null as null | ((order: unknown, lines: unknown) => Promise<void>) }));
const fakeStripe = { checkout: { sessions: {
  create: async (params: Record<string, unknown>) => {
    await stripe.stops.beforeCreate.shift()?.();
    const id = `cs_test_w530p${crypto.randomUUID().replaceAll('-', '')}`;
    stripe.sessions.set(id, { id, status: 'open', payment_status: 'unpaid', ...params });
    return { id, client_secret: `${id}_secret_x`, livemode: false, expires_at: params.expires_at ?? Math.floor(Date.now() / 1000) + 3600 };
  },
  retrieve: async (id: string) => {
    const session = stripe.sessions.get(id);
    if (!session) throw Object.assign(new Error('No such session'), { code: 'resource_missing' });
    return session;
  },
  expire: async (id: string) => {
    await stripe.stops.beforeExpire.shift()?.();
    const session = stripe.sessions.get(id)!;
    if (session.status !== 'open') throw Object.assign(new Error('Only open sessions can be expired'), { statusCode: 400 });
    session.status = 'expired';
    return session;
  },
  update: vi.fn(), list: vi.fn(),
} } };

const realFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  const response = await realFetch(...args);
  if (String(args[0]).includes('/rpc/claim_checkout')) await stripe.stops.afterClaim.shift()?.();
  return response;
};

vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createPublicClient: () => anon, createClient: async () => ({ from: anon.from.bind(anon),
  rpc: async (name: string, args: Record<string, unknown>) => {
    if (name !== 'free_grant_context') return anon.rpc(name, args);
    await stripe.stops.beforeFreeGrant.shift()?.();
    return { data: [], error: null };
  },
  auth: { getUser: async () => ({ data: { user: stripe.authError ? null : stripe.user }, error: stripe.authError }) } }) }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(),
  checkRateLimit: async () => true, checkRateLimitForIdentifier: async () => true, getRateLimitIdentifier: async () => 'w530p-test' }));
vi.mock('@/lib/security/identity-rate-limit', () => ({ checkIdentityRateLimit: async () => true }));
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
vi.mock('@/lib/orders/transfer-token', () => ({ createTransferTokenSigner: () => () => 'signed' }));
vi.mock('@/lib/orders/transfer-mail', () => ({ sendOrderNotice: vi.fn() }));
vi.mock('@/lib/orders/bank-transfer-service', () => ({ dispatchTransferEvent: vi.fn() }));
vi.mock('@/lib/orders/place-order', async original => {
  const actual = await original<typeof import('@/lib/orders/place-order')>();
  return { ...actual, placeOrder: async (...args: Parameters<typeof actual.placeOrder>) => {
    await stripe.stops.beforePlace.shift()?.();
    const save = stripe.saveOver;
    stripe.saveOver = null;
    if (save) await save({ ...args[1], checkout_claim: (args as unknown[])[3] }, args[2]);
    const placed = save ? { success: true as const } : await actual.placeOrder(...args);
    await stripe.stops.afterPlace.shift()?.();
    return placed;
  } };
});
vi.mock('@/lib/checkout/holds', async original => {
  const actual = await original<typeof import('@/lib/checkout/holds')>();
  return { ...actual, holdCheckout: async (...args: Parameters<typeof actual.holdCheckout>) => {
    const held = await actual.holdCheckout(...args);
    if (args[1].store !== false) await stripe.stops.afterHold.shift()?.();
    return held;
  } };
});
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => {
  if (stripe.down) throw new Error('Stripe is not configured');
  await stripe.stops.afterAccessCheck.shift()?.();
  return fakeStripe;
} }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({
  tax_mode: 'local', automatic_tax: { enabled: false }, tax_id_collection: { enabled: false }, billing_address_collection: 'auto',
  expires_hours: 24, collect_terms_of_service: false, paymentMethodMode: 'automatic', payment_method_types: ['card'],
}) }));

import { POST as openCard } from '@/app/api/create-payment-intent/route';
import { POST as savePayment } from '@/app/api/update-payment-metadata/route';
import { POST as transfer } from '@/app/api/orders/bank-transfer/route';
import { POST as verifyPayment } from '@/app/api/verify-payment/route';
import { POST as verifyCoupon } from '@/app/api/coupons/verify/route';
import { GET as availability } from '@/app/api/public/products/[slug]/availability/route';
import { holdCheckout } from '@/lib/checkout/holds';
import { SALE_UNITS_CODE } from '@/lib/checkout/sale-units';
import { ProductValidationService } from '@/lib/services/product-validation';
import { getTestDatabaseContainer } from '../../helpers/database-container';

let productId: string, sessionId: string | undefined, couponId: string | undefined, bankConfig: Record<string, unknown>;

const request = (path: string, body: unknown) => new NextRequest(`http://localhost${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function card(email: string, extra: Record<string, unknown> = {}) {
  const response = await openCard(request('/api/create-payment-intent', { productId, email, sessionId, ...extra }));
  return { status: response.status, body: await response.json() as { clientSecret: string; bindingToken: string; code?: string; cardSession?: { clientSecret: string; bindingToken: string } } };
}
const pairOf = ({ body }: Awaited<ReturnType<typeof card>>) => ({ clientSecret: body.clientSecret, bindingToken: body.bindingToken });
async function order(email: string, extra: Record<string, unknown>) {
  const response = await transfer(request('/api/orders/bank-transfer', { productId, email, sessionId, termsAccepted: true,
    captchaToken: 'solved', moduleValues: { buyer: { type: 'person', first_name: 'Anna', last_name: 'Seat', email } }, ...extra }));
  return { status: response.status, body: await response.json() as { code?: string; error?: string; cardSession?: ReturnType<typeof pairOf> } };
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
  stripe.authError = null; stripe.down = false; stripe.user = null; stripe.sessions.clear(); sessionId = couponId = undefined;
  stripe.saveOver = null;
  for (const queue of Object.values(stripe.stops)) queue.length = 0;
  bankConfig = (await db.from('bank_transfer_config').select('*').single().throwOnError()).data!;
  await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: 'Test shop',
    bank_account_number: 'PL61109010140000071219812874' }).eq('id', bankConfig.id as string).throwOnError();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.from('coupon_reservations').delete().eq('product_id', productId);
  await db.from('payment_transactions').delete().eq('product_id', productId);
  if (couponId) {
    await db.from('coupon_redemptions').delete().eq('coupon_id', couponId).throwOnError();
    await db.from('coupons').delete().eq('id', couponId).throwOnError();
  }
  await db.from('product_sessions').delete().eq('product_id', productId);
  await db.from('products').delete().eq('id', productId);
  await db.from('bank_transfer_config').upsert(bankConfig).throwOnError();
  for (const id of accounts.splice(0)) await db.auth.admin.deleteUser(id);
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

const accounts: string[] = [];
async function signIn(email = address(), confirmed = true) {
  const { data, error } = await db.auth.admin.createUser({ email, email_confirm: confirmed });
  if (error) throw error;
  accounts.push(data.user.id);
  stripe.user = { ...data.user, email };
  return email;
}

async function startPayment(email: string, status = 'processing') {
  const opened = await card(email);
  expect(opened.status).toBe(200);
  const pair = pairOf(opened);
  const id = pair.clientSecret.split('_secret_')[0];
  stripe.sessions.get(id)!.payment_intent = { status };
  return { id, pair };
}

describe('card payments on the signed-in account', () => {
  it('returns the account payment for checking and keeps its last seat without a saved pair', async () => {
    await lastSeatEvent();
    const email = await signIn();
    const { id, pair } = await startPayment(email);
    const retrieve = vi.spyOn(fakeStripe.checkout.sessions, 'retrieve');
    const result = await order(email, {});
    expect(result).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_PENDING',
      cardSession: { clientSecret: id, bindingToken: pair.bindingToken } } });
    expect(retrieve.mock.calls.map(([session]) => session)).toEqual([id]);
    expect(await orders()).toEqual(['pending']);
    expect(await heldSeats()).toBe(1);
    expect(await card(email, { ...result.body.cardSession, expireOnly: true })).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_PENDING' } });
  });

  it('checks each session once, including a second payment absent from the request', async () => {
    await createProduct();
    const email = await signIn();
    const older = await startPayment(email, 'requires_payment_method');
    const latest = await startPayment(email, 'requires_payment_method');
    // Both opened at the same moment: neither request saw the other's order.
    Object.assign(stripe.sessions.get(older.id)!, { status: 'open', payment_intent: { status: 'processing' } });
    await db.from('payment_transactions').update({ status: 'pending' }).eq('session_id', older.id).throwOnError();
    const retrieve = vi.spyOn(fakeStripe.checkout.sessions, 'retrieve');
    const result = await order(email, { cardSession: latest.pair });
    expect(result).toMatchObject({ status: 409, body: { cardSession: { clientSecret: older.id } } });
    expect(retrieve.mock.calls.map(([id]) => id)).toEqual([latest.id, older.id]);
    expect(await orders()).toEqual(['abandoned', 'pending']);
  });

  it('replaces its own last coupon use after a reload and leaves renewals and other accounts alone', async () => {
    await createProduct();
    await startPayment(await signIn());
    const email = await signIn();
    const renewal = await startPayment(email);
    await db.from('payment_transactions').update({ metadata: { sellf_renewal: { access_id: crypto.randomUUID(), access_version: 1 } } })
      .eq('session_id', renewal.id).throwOnError();
    const current = await startPayment(email, 'requires_payment_method');
    const { code } = await lastUseCoupon(async () => current.pair.clientSecret);
    const retrieve = vi.spyOn(fakeStripe.checkout.sessions, 'retrieve');
    expect((await order(email, { couponCode: code })).status).toBe(200);
    expect(retrieve.mock.calls.map(([id]) => id)).toEqual([current.id]);
    expect(await orders()).toEqual(['abandoned', 'awaiting_payment', 'pending', 'pending']);
  });

  it.each([new AuthRetryableFetchError('offline', 0), Object.assign(new Error(), { status: 429 }),
    Object.assign(new Error(), { status: 502 })])('keeps the card payment through a temporary account error ($status)', async error => {
    await lastSeatEvent();
    const email = await signIn();
    const { pair } = await startPayment(email);
    const retrieve = vi.spyOn(fakeStripe.checkout.sessions, 'retrieve');
    stripe.authError = error;
    const transfer = await order(email, { cardSession: pair });
    const online = await card(email, { ownSession: pair });
    expect([transfer.status, online.status]).toEqual([503, 503]);
    expect(transfer.body.code).toBeUndefined();
    expect(online.body.code).toBeUndefined();
    expect(retrieve).not.toHaveBeenCalled();
    expect(stripe.sessions.size).toBe(1);
    stripe.authError = null;
    expect(await order(email, { cardSession: pair })).toMatchObject({ status: 409,
      body: { code: 'CHECKOUT_PAYMENT_PENDING', cardSession: { bindingToken: pair.bindingToken } } });
    expect(retrieve).toHaveBeenCalledOnce();
    expect(await orders()).toEqual(['pending']);
    expect(await heldSeats()).toBe(1);
  });

  it.each([new AuthSessionMissingError(), Object.assign(new Error(), { status: 401 })])('allows a guest order without a valid login ($status)', async error => {
    await lastSeatEvent();
    stripe.authError = error;
    const email = address();
    const { id, pair } = await startPayment(email, 'requires_payment_method');
    expect((await order(email, { cardSession: pair })).status).toBe(200);
    expect(stripe.sessions.get(id)?.status).toBe('expired');
    expect(await orders()).toEqual(['abandoned', 'awaiting_payment']);
    expect(await heldSeats()).toBe(1);
  });

  it('keeps the bank approval until its buyer asks to start over', async () => {
    await lastSeatEvent();
    const email = await signIn();
    const owner = stripe.user;
    const { pair } = await startPayment(email, 'requires_action');
    const expire = vi.spyOn(fakeStripe.checkout.sessions, 'expire');
    const close = { ...pair, expireOnly: true, cancelAction: true };
    expect(await card(await signIn(), close)).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION' } });
    expect(expire).not.toHaveBeenCalled();
    expect(await heldSeats()).toBe(1);
    expect(await orders()).toEqual(['pending']);
    stripe.user = owner;
    expect((await card(email, close)).status).toBe(200);
    expect(expire).toHaveBeenCalledOnce();
    expect(await orders()).toEqual(['abandoned']);
    expect(await heldSeats()).toBe(0);
  });
});

describe('a second card checkout on the signed-in account', () => {
  it.each([['requires_action', 'ACTION'], ['processing', 'PENDING'], ['succeeded', 'PAID']])(
    'waits for the payment started on another device (%s)', async (status, code) => {
      await createProduct();
      const email = await signIn();
      const { id, pair } = await startPayment(email, status);
      const second = await card(email);
      expect(second).toMatchObject({ status: 409, body: { code: `CHECKOUT_PAYMENT_${code}`,
        cardSession: { clientSecret: id, bindingToken: pair.bindingToken } } });
      expect(stripe.sessions.size).toBe(1);
      expect(await orders()).toEqual(['pending']);
    });

  it('opens once the buyer starts over with the returned payment', async () => {
    await createProduct();
    const email = await signIn();
    const { id } = await startPayment(email, 'requires_action');
    const { cardSession } = (await card(email)).body;
    expect((await card(email, { ...cardSession, expireOnly: true, cancelAction: true })).status).toBe(200);
    expect(stripe.sessions.get(id)?.status).toBe('expired');
    expect((await card(email)).status).toBe(200);
    expect(await orders()).toEqual(['abandoned', 'pending']);
  });

  it('closes the form left open on another device', async () => {
    await createProduct();
    const email = await signIn();
    const first = pairOf(await card(email)).clientSecret.split('_secret_')[0];
    expect((await card(email)).status).toBe(200);
    expect(stripe.sessions.get(first)?.status).toBe('expired');
    expect(await orders()).toEqual(['abandoned', 'pending']);
  });

  it('is not held by another account, a guest or a renewal', async () => {
    await createProduct();
    await startPayment(address());
    await startPayment(await signIn());
    const email = await signIn();
    const renewal = await startPayment(email);
    await db.from('payment_transactions').update({ metadata: { sellf_renewal: { access_id: crypto.randomUUID(), access_version: 1 } } })
      .eq('session_id', renewal.id).throwOnError();
    expect((await card(email)).status).toBe(200);
    expect(await orders()).toEqual(['pending', 'pending', 'pending', 'pending']);
  });

  const seen = async () => {
    const { data } = await db.from('products').select('slug').eq('id', productId).single().throwOnError();
    const response = await availability(new NextRequest(`http://localhost/api/public/products/${data!.slug}/availability`),
      { params: Promise.resolve({ slug: data!.slug }) });
    return ((await response.json()).sessions as { id: string; soldOut: boolean }[]).find(s => s.id === sessionId)?.soldOut;
  };

  async function guestForm(email: string, extra: Record<string, unknown> = {}) {
    const buyer = stripe.user;
    stripe.user = null;
    const opened = await card(email, extra);
    stripe.user = buyer;
    expect(opened.status).toBe(200);
    return idOf(opened);
  }

  it('keeps the unpaid account order visible to its buyer', async () => {
    await createProduct();
    const email = await signIn();
    const id = idOf(await card(email));
    const response = await verifyPayment(request('/api/verify-payment', { session_id: id }));
    expect(await response.json()).toMatchObject({ payment_status: 'unpaid', metadata: { product_id: productId, user_id: stripe.user!.id } });
  });

  it('returns only payment state for an unpaid guest invoice', async () => {
    await createProduct({ checkout_profile: null });
    const email = await signIn();
    const id = await guestForm(email);
    const session = stripe.sessions.get(id)!;
    Object.assign(session.metadata as object, { full_name: 'Anna Seat', company_name: 'Company', nip: '1234567890', address: 'Main 1' });
    session.customer_details = { email };
    session.payment_intent = { status: 'requires_action' };
    const { cardSession } = (await card(email)).body;
    expect(cardSession?.clientSecret).toBe(id);
    const response = await verifyPayment(request('/api/verify-payment', { session_id: cardSession!.clientSecret }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ session_id: id, status: 'open', payment_status: 'unpaid' });
  });

  it.each(['card', 'transfer'])('keeps the account coupon ahead of a newer guest form (%s)', async method => {
    await createProduct();
    const email = await signIn();
    const { code } = await lastUseCoupon(async () => (await card(email)).body.clientSecret);
    await guestForm(email);
    if (method === 'card') {
      const result = await verifyCoupon(request('/api/coupons/verify', { code, productId, email }));
      expect.soft(await result.json()).toMatchObject({ valid: true });
    }
    expect((await (method === 'card' ? card : order)(email, { couponCode: code })).status).toBe(200);
  });

  it('shows and replaces the last account seat ahead of a newer guest form for another date', async () => {
    await lastSeatEvent();
    const email = await signIn();
    expect((await card(email)).status).toBe(200);
    const { data: other } = await db.from('product_sessions').insert({ product_id: productId, starts_at: '2099-07-01T12:00:00Z',
      capacity: 1, title: 'July' }).select('id').single().throwOnError();
    await db.from('product_price_tiers').insert({ session_id: other!.id, label: 'Regular', price: 100, sort: 0 }).throwOnError();
    await guestForm(email, { sessionId: other!.id });
    expect.soft(await seen()).toBe(false);
    expect((await card(email)).status).toBe(200);
    expect(await heldSeats()).toBe(1);
  });

  it('keeps the last account sale unit ahead of a newer guest form', async () => {
    await createProduct({ sale_price: 60, sale_quantity_limit: 1 });
    const email = await signIn();
    const id = idOf(await card(email));
    await guestForm(email);
    expect(await holdCheckout(db, { sessionId: id, productId, couponId: null, quantity: 1, unitPrice: 60, currency: 'PLN',
      email, source: null, expiresAt: Math.floor(Date.now() / 1000) + 600 })).toMatchObject({ ok: true, limited: true });
    const next = await card(email, { saleSoldOut: true });
    expect(next.status).toBe(200);
    const { data } = await db.from('payment_transactions').select('amount').eq('session_id', idOf(next)).single().throwOnError();
    expect(data!.amount).toBe(6000);
  });

  it.each(['card', 'transfer'])('closes 60 guest forms five at a time before %s', async method => {
    await createProduct();
    const email = await signIn();
    for (let i = 0; i < 60; i++) await guestForm(email);
    let active = 0, peak = 0;
    const expire = fakeStripe.checkout.sessions.expire;
    vi.spyOn(fakeStripe.checkout.sessions, 'expire').mockImplementation(async id => {
      peak = Math.max(peak, ++active);
      try { return await expire(id); } finally { active--; }
    });
    expect((await (method === 'card' ? card : order)(email, {})).status).toBe(200);
    expect((await orders()).filter(status => status === 'abandoned')).toHaveLength(60);
    expect(peak).toBe(5);
  });

  it.each(['card', 'transfer'])('returns the first refusal in list order before %s', async method => {
    await createProduct();
    const email = await signIn();
    const older = await guestForm(email);
    const newest = await guestForm(email);
    stripe.sessions.get(newest)!.payment_intent = { status: 'requires_action' };
    const retrieve = fakeStripe.checkout.sessions.retrieve;
    vi.spyOn(fakeStripe.checkout.sessions, 'retrieve').mockImplementation(async id => {
      if (id === older) throw new Error('offline');
      return retrieve(id);
    });
    expect(await (method === 'card' ? card : order)(email, {})).toMatchObject({
      status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION', cardSession: { clientSecret: newest } },
    });
  });

  it('shows the last seat held as a guest after sign-in and checks the card before a transfer', async () => {
    await lastSeatEvent();
    const email = address();
    const { id, pair } = await startPayment(email, 'requires_action');
    expect(await seen()).toBe(true);
    await signIn(email);
    expect(await seen()).toBe(false);
    expect(await card(email)).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION' } });
    expect(await order(email, {})).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION',
      cardSession: { clientSecret: id, bindingToken: pair.bindingToken } } });
    stripe.sessions.get(id)!.payment_intent = { status: 'requires_payment_method' };
    expect((await order(email, {})).status).toBe(200);
    expect(await orders()).toEqual(['abandoned', 'awaiting_payment']);
    expect(await heldSeats()).toBe(1);
  });

  it('does not associate a form without an address with an account', async () => {
    await createProduct();
    const { id } = await startPayment('');
    await signIn();
    stripe.user!.email = 'pending@sellf.app';
    expect((await card(stripe.user!.email)).status).toBe(200);
    expect(stripe.sessions.get(id)?.status).toBe('open');
  });

  it('counts the guest coupon hold for the confirmed account alone', async () => {
    await createProduct();
    const email = address();
    const { code } = await lastUseCoupon(async () => (await card(email)).body.clientSecret);
    const valid = async () => (await (await verifyCoupon(request('/api/coupons/verify', { code, productId, email }))).json()).valid;
    expect(await valid()).toBe(false);
    await signIn(email);
    expect(await valid()).toBe(true);
  });

  it('shows and gives the buyer the last seat they hold themselves, and nobody else', async () => {
    await lastSeatEvent();
    const email = await signIn();
    const buyer = stripe.user;
    const first = await card(email);
    expect(first.status).toBe(200);
    expect(await seen()).toBe(false);
    stripe.user = null;
    expect(await seen()).toBe(true);
    expect((await card(address())).status).toBe(409);
    await signIn();
    expect(await seen()).toBe(true);
    stripe.user = buyer;
    expect((await card(email)).status).toBe(200);
    // Back on the first device, whose session is closed by now.
    expect((await card(email, pairOf(first))).status).toBe(200);
    expect(await heldSeats()).toBe(1);
    expect(await orders()).toEqual(['abandoned', 'abandoned', 'pending']);
  });

  it('leads to the payment check when the last seat waits for the bank', async () => {
    await lastSeatEvent();
    const email = await signIn();
    const { id } = await startPayment(email, 'requires_action');
    expect(await card(email)).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION', cardSession: { clientSecret: id } } });
    expect(await heldSeats()).toBe(1);
  });

  it('keeps the promotional price and the last coupon use the buyer holds on another device', async () => {
    await createProduct({ sale_price: 60, sale_quantity_limit: 1 });
    const email = await signIn();
    const buyer = stripe.user;
    const { code, session } = await lastUseCoupon(async () => pairOf(await card(email)).clientSecret);
    await db.rpc('hold_checkout_session', { p_session_id: session, p_product_id: productId, p_coupon_id: couponId, p_quantity: 1,
      p_unit_price: 60, p_currency: 'PLN', p_email: email, p_source: null, p_expires_at: new Date(Date.now() + 600_000).toISOString() }).throwOnError();
    const valid = async () => (await (await verifyCoupon(request('/api/coupons/verify', { code, productId, email }))).json()).valid;
    stripe.user = null;
    expect(await card(address())).toMatchObject({ status: 409, body: { code: SALE_UNITS_CODE } });
    expect(await valid()).toBe(false);
    stripe.user = buyer;
    expect(await valid()).toBe(true);
    // The page may still carry the answer it got before: the held unit wins over the regular price.
    expect((await card(email, { couponCode: code, saleSoldOut: true })).status).toBe(200);
    expect(stripe.sessions.get(session)?.status).toBe('expired');
    const { data } = await db.from('payment_transactions').select('amount').eq('product_id', productId).eq('status', 'pending').single().throwOnError();
    expect(Number(data!.amount)).toBe(5400);
  });

  it('opens nothing while Stripe cannot confirm the earlier payment', async () => {
    await createProduct();
    const email = await signIn();
    await startPayment(email);
    vi.spyOn(fakeStripe.checkout.sessions, 'retrieve').mockRejectedValueOnce(new Error('offline'));
    expect((await card(email)).status).toBe(503);
    expect(stripe.sessions.size).toBe(1);
  });
});

/** Holds one request at a stop; `reached` tells whether it waits there or has answered without getting so far. */
function stop(name: string) {
  let arrive!: () => void, open!: () => void;
  const arrived = new Promise<void>(resolve => { arrive = resolve; });
  const opened = new Promise<void>(resolve => { open = resolve; });
  stripe.stops[name].push(() => { arrive(); return opened; });
  return { open, reached: (request: Promise<unknown>): Promise<boolean> => Promise.race([arrived.then(() => true), request.then(() => false)]) };
}
const psql = ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1'];
const sql = (input: string) => execFileSync('docker', psql, { input, encoding: 'utf8' }).trim();
const idOf = (opened: Awaited<ReturnType<typeof card>>) => opened.body.clientSecret.split('_secret_')[0];
const openSessions = () => [...stripe.sessions.values()].filter(session => session.status === 'open').map(session => session.id);
const holds = async () => (await db.from('coupon_reservations').select('session_id').eq('product_id', productId).throwOnError())
  .data!.map(row => row.session_id);
const expiredAnswer = { status: 409, body: { code: 'checkout_session_expired' } };

describe.each(['direct', 'managed'])('two card checkouts of one account at the same moment (%s)', mode => {
  let shop: { id: string; managed_payments_enabled: boolean };
  beforeEach(async () => {
    shop = (await db.from('shop_config').select('id, managed_payments_enabled').single().throwOnError()).data!;
    await db.from('shop_config').update({ managed_payments_enabled: true }).eq('id', shop.id).throwOnError();
  });
  afterEach(async () => {
    await db.from('shop_config').update({ managed_payments_enabled: shop.managed_payments_enabled }).eq('id', shop.id).throwOnError();
  });
  const product = (extra: Record<string, unknown> = {}) => createProduct(mode === 'managed'
    ? { sales_mode: 'managed', stripe_tax_code: 'txcd_10103001', checkout_profile: null, ...extra } : extra);
  const open = (email: string, extra: Record<string, unknown> = {}) => card(email, { termsAccepted: true, ...extra });

  /** Stripe took the money and the webhook settled the order. */
  async function pay(id: string) {
    Object.assign(stripe.sessions.get(id)!, { status: 'complete', payment_status: 'paid' });
    const { data: saved } = await db.from('payment_transactions').select('amount, currency, customer_email, user_id, coupon_id').eq('session_id', id).single().throwOnError();
    const { data } = await db.rpc('process_stripe_payment_completion_with_bump', { session_id_param: id, product_id_param: productId,
      customer_email_param: saved!.customer_email, amount_total: saved!.amount, currency_param: saved!.currency,
      stripe_payment_intent_id: `pi_${crypto.randomUUID().replaceAll('-', '')}`, user_id_param: saved!.user_id, coupon_id_param: saved!.coupon_id }).throwOnError();
    expect(data, JSON.stringify(data)).toMatchObject({ success: true, access_granted: true });
  }
  async function saveDetails(opened: Awaited<ReturnType<typeof card>>, email: string) {
    const response = await savePayment(new NextRequest('http://localhost/api/update-payment-metadata', { method: 'POST',
      headers: { 'content-type': 'application/json', origin: process.env.SITE_URL! },
      body: JSON.stringify({ ...pairOf(opened), productId, email, locale: 'en', termsAccepted: true,
        moduleValues: { buyer: { type: 'person', first_name: 'Anna', last_name: 'Seat', email } } }) }));
    return { status: response.status, body: await response.json() };
  }
  async function submitDetails(opened: Awaited<ReturnType<typeof card>>, email: string) {
    if (mode === 'direct') expect(await saveDetails(opened, email)).toMatchObject({ status: 200, body: { success: true } });
  }

  if (mode === 'direct') it.each(['open', 'requires_action', 'processing', 'succeeded', 'settled'])(
    'checks a guest address saved after the account opened its form at Pay (%s)', async state => {
      await product();
      const guest = await open('');
      const email = await signIn();
      const account = await open(email);
      const buyer = stripe.user;
      stripe.user = null;
      await submitDetails(guest, email);
      const id = idOf(guest);
      if (state === 'settled') await pay(id);
      else if (state !== 'open') stripe.sessions.get(id)!.payment_intent = { status: state };
      stripe.user = buyer;
      const result = await saveDetails(account, email);
      if (state === 'open') {
        expect(result.status).toBe(200);
        expect(stripe.sessions.get(id)?.status).toBe('expired');
        await pay(idOf(account));
        expect(await orders()).toEqual(['abandoned', 'completed']);
      } else {
        const code = state === 'requires_action' ? 'ACTION' : state === 'processing' ? 'PENDING' : 'PAID';
        expect(result).toMatchObject({ status: 409, body: { code: `CHECKOUT_PAYMENT_${code}`,
          cardSession: { clientSecret: id, bindingToken: guest.body.bindingToken } } });
        if (state !== 'settled') await pay(id);
        expect(await orders()).toEqual(state === 'settled' ? ['abandoned', 'completed'] : ['completed', 'pending']);
      }
    });
  /** The account opens its form, then a guest pays for the same address. */
  async function paidBesideOpenForm(older = 0) {
    await product({ allow_repeat_purchase: true });
    const email = await signIn();
    const buyer = stripe.user;
    const guestPays = async () => {
      stripe.user = null;
      const guest = await open(email);
      await pay(idOf(guest));
      stripe.user = buyer;
      return guest;
    };
    for (let i = 0; i < older; i++) await guestPays();
    const account = await open(email);
    return { email, account, guest: await guestPays() };
  }

  if (mode === 'direct') it('sells another copy to a buyer who returns after the paid answer', async () => {
    const { email, account, guest } = await paidBesideOpenForm(2);
    expect(await saveDetails(account, email)).toMatchObject({ status: 409,
      body: { code: 'CHECKOUT_PAYMENT_PAID', cardSession: { clientSecret: idOf(guest) } } });
    expect(stripe.sessions.get(idOf(account))?.status).toBe('expired');
    await expectPayable(await open(email, pairOf(account)), email);
    expect(await orders()).toEqual(['abandoned', 'completed', 'completed', 'completed', 'completed']);
  });

  if (mode === 'direct') it('takes no payment while Stripe cannot close the form of a paid buyer', async () => {
    const { email, account } = await paidBesideOpenForm();
    vi.spyOn(fakeStripe.checkout.sessions, 'expire').mockRejectedValueOnce(new Error('offline'));
    expect((await saveDetails(account, email)).status).toBe(503);
    expect(await orders()).toEqual(['completed', 'pending']);
  });

  if (mode === 'direct') it.each([['earlier', -30, 1, 200], ['later', 30, -1, 409]])(
    'compares the grant time as a moment (%s, written in another zone)', async (_, minutes, zone, status) => {
      const { email, account, guest } = await paidBesideOpenForm();
      const opened = (await db.from('payment_transactions').select('created_at').eq('session_id', idOf(account)).single().throwOnError()).data!;
      const local = new Date(Date.parse(opened.created_at!) + (minutes + zone * 60) * 60_000);
      const grantedAt = local.toISOString().replace('Z', `${zone > 0 ? '+' : '-'}01:00`);
      const key = `${stripe.user!.id}:${productId}`;
      const { data: row } = await db.from('payment_transactions').select('access_terms').eq('session_id', idOf(guest)).single().throwOnError();
      const terms = row!.access_terms as Record<string, object>;
      await db.from('payment_transactions').update({ access_terms: { ...terms, [key]: { ...terms[key], grantedAt } } })
        .eq('session_id', idOf(guest)).throwOnError();
      expect((await saveDetails(account, email)).status).toBe(status);
    });

  /** The buyer clicks "Pay": our side accepts it for an open session only. Managed Payments takes it in Stripe's own form. */
  async function expectPayable(opened: Awaited<ReturnType<typeof card>>, email: string) {
    expect(openSessions()).toEqual([idOf(opened)]);
    expect((await orders()).filter(status => status === 'pending')).toHaveLength(1);
    await submitDetails(opened, email);
    await pay(idOf(opened));
  }

  if (mode === 'direct') it('allows a new repeat order after a completed guest payment', async () => {
    await product({ allow_repeat_purchase: true });
    const email = address();
    const guest = await open(email);
    await signIn(email);
    await pay(idOf(guest));
    await expectPayable(await open(email), email);
    expect(await orders()).toEqual(['completed', 'completed']);
  });

  /** The first request stands at `at` while the second one opens its checkout. */
  async function overtaken(at: string, extra: Record<string, unknown> = {}) {
    await product(extra);
    const email = await signIn();
    const held = stop(at);
    const first = open(email);
    await held.reached(first);
    const second = await open(email);
    expect(second.status).toBe(200);
    return { email, first, held, second: idOf(second), pair: pairOf(second) };
  }

  describe('signing in on another device during a guest payment', () => {
    it.each(['approve', 'restart'])('follows the same bank approval until the buyer chooses to %s', async decision => {
      await product(decision === 'approve' ? { checkout_profile: null } : {});
      const email = address();
      const guest = await open(mode === 'direct' ? '' : email.toUpperCase());
      expect(guest.status).toBe(200);
      await submitDetails(guest, email.toUpperCase());
      const id = idOf(guest);
      stripe.sessions.get(id)!.payment_intent = { status: 'requires_action' };
      await signIn(email.toUpperCase());
      const next = await open(email);
      expect(next).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION' } });
      expect(next.body.cardSession).toEqual({ clientSecret: id, bindingToken: guest.body.bindingToken });
      expect(openSessions()).toEqual([id]);
      const check = { ...next.body.cardSession, expireOnly: true };
      if (decision === 'approve') {
        await pay(id);
        expect(await open(email, check)).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_PAID' } });
        expect(await orders()).toEqual(['completed']);
      } else {
        expect((await open(email, { ...check, cancelAction: true })).status).toBe(200);
        expect(stripe.sessions.get(id)?.status).toBe('expired');
        await expectPayable(await open(email), email);
        expect(await orders()).toEqual(['abandoned', 'completed']);
      }
      const access = await db.from('user_product_access').select('user_id').eq('product_id', productId).throwOnError();
      expect(access.data).toEqual([{ user_id: stripe.user!.id }]);
    });

    it.each(['processing', 'succeeded', 'settled'])('checks the guest payment at opening (%s)', async status => {
      await product();
      const email = address();
      const guest = await open(email);
      await signIn(email);
      if (status === 'settled') await pay(idOf(guest));
      else stripe.sessions.get(idOf(guest))!.payment_intent = { status };
      expect(await open(email)).toMatchObject(status === 'settled'
        ? { status: 400, body: { error: 'You already have access to this product' } }
        : { status: 409, body: { code: status === 'processing' ? 'CHECKOUT_PAYMENT_PENDING' : 'CHECKOUT_PAYMENT_PAID' } });
      expect(stripe.sessions.size).toBe(1);
    });

    it('replaces an unpaid guest form with a known address', async () => {
      await product();
      const email = address();
      const guest = await open(email);
      await signIn(email);
      await expectPayable(await open(email), email);
      expect(stripe.sessions.get(idOf(guest))?.status).toBe('expired');
    });

    it.each(['guest', 'unconfirmed', 'other email', 'other product', 'renewal'])('keeps unrelated guest payments separate (%s)', async kind => {
      await product();
      const email = address();
      const guest = await open(email);
      const id = idOf(guest);
      stripe.sessions.get(id)!.payment_intent = { status: 'requires_action' };
      if (kind === 'renewal') await db.from('payment_transactions').update({ metadata: { sellf_renewal: {} } }).eq('session_id', id).throwOnError();
      if (kind !== 'guest') await signIn(kind === 'other email' ? address() : email, kind !== 'unconfirmed');
      const original = productId;
      try {
        if (kind === 'other product') await product();
        const next = await open(email);
        expect(next.status).toBe(200);
        expect(next.body.cardSession).toBeUndefined();
        expect(stripe.sessions.get(id)?.status).toBe('open');
      } finally {
        if (kind === 'other product') {
          await db.from('payment_transactions').delete().eq('product_id', original).throwOnError();
          await db.from('products').delete().eq('id', original).throwOnError();
        }
      }
    });
  });

  it('hands out one payable session when both pass the first check', async () => {
    await product();
    const email = await signIn();
    let waiting = 0, meet!: () => void;
    const both = new Promise<void>(resolve => { meet = resolve; });
    const wait = async () => { if (++waiting === 2) meet(); await both; };
    stripe.stops.beforeCreate.push(wait, wait);
    const [winner, loser] = (await Promise.all([open(email), open(email)])).sort((a, b) => a.status - b.status);
    expect(winner.status).toBe(200);
    expect(loser).toMatchObject(expiredAnswer);
    expect(loser.body.clientSecret).toBeUndefined();
    expect(openSessions()).toEqual([idOf(winner)]);
    expect(await orders()).toEqual(['pending']);
  });

  it.each(['afterAccessCheck', 'beforeCreate', 'beforePlace'])('opens nothing once the other checkout was paid meanwhile (%s)', async at => {
    const { email, first, held, second } = await overtaken(at);
    await pay(second);
    held.open();
    const answer = await first;
    expect(answer).toMatchObject(at === 'afterAccessCheck'
      ? { status: 400, body: { error: 'You already have access to this product' } } : expiredAnswer);
    expect(answer.body.clientSecret).toBeUndefined();
    expect(openSessions()).toEqual([]);
    expect(await orders()).toEqual(['completed']);
    expect((await open(email)).status).toBe(400);
  });

  it.each(['beforeCreate', 'beforePlace'])('keeps the form the buyer sees after a reload during opening (%s)', async at => {
    const { first, held, second } = await overtaken(at);
    held.open();
    expect(await first).toMatchObject(expiredAnswer);
    expect(openSessions()).toEqual([second]);
    expect(await orders()).toEqual(['pending']);
    await pay(second);
  });

  /** What the last one in line holds: a date with one seat, or one promotional unit taken as the managed session opens. */
  const lastOne = () => mode === 'direct' ? lastSeatEvent() : product({ sale_price: 60, sale_quantity_limit: 1 });
  const held = async () => mode === 'direct' ? heldSeats() : (await holds()).length;

  // Stopped right after claiming the product, or while closing the form left open before.
  it.each([['afterClaim', 2], ['afterClaim', 3], ['beforeExpire', 2], ['beforeExpire', 3]] as const)(
    'keeps the newest form when an older request goes on after it (%s, %i requests)', async (at, count) => {
      await lastOne();
      const email = await signIn();
      const before = at === 'beforeExpire' ? { ownSession: pairOf(await open(email)) } : {};
      const older = [];
      for (let i = 1; i < count; i++) {
        const waiting = stop(at);
        const answer = open(email, before);
        expect(await waiting.reached(answer)).toBe(true);
        older.push({ waiting, answer });
      }
      const newest = await open(email);
      expect(newest.status).toBe(200);
      for (const { waiting, answer } of older) {
        waiting.open();
        const refused = await answer;
        expect(refused).toMatchObject(expiredAnswer);
        expect(refused.body.clientSecret).toBeUndefined();
      }
      expect(await held()).toBe(1);
      if (mode === 'managed') expect(await holds()).toEqual([idOf(newest)]);
      await expectPayable(newest, email);
    });

  it.each([['afterClaim', false], ['afterClaim', true], ['beforeExpire', false], ['beforeExpire', true]] as const)(
    'opens nothing when the earlier form is paid before it is closed (%s, settled: %s)', async (at, settled) => {
      await product();
      const email = await signIn();
      const earlier = await open(email);
      const waiting = stop(at);
      const next = open(email);
      expect(await waiting.reached(next)).toBe(true);
      if (settled) await pay(idOf(earlier));
      else Object.assign(stripe.sessions.get(idOf(earlier))!, { status: 'complete', payment_status: 'paid' });
      waiting.open();
      const answer = await next;
      expect(answer).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_PAID', cardSession: { clientSecret: idOf(earlier) } } });
      expect(answer.body.clientSecret).toBeUndefined();
      expect(stripe.sessions.size).toBe(1);
      expect(await orders()).toEqual([settled ? 'completed' : 'pending']);
    });

  it('opens nothing when a newer checkout was paid right after the older one claimed the product', async () => {
    const { first, held: waiting, second } = await overtaken('afterClaim');
    await pay(second);
    waiting.open();
    expect(await first).toMatchObject({ status: 400, body: { error: 'You already have access to this product' } });
    expect(stripe.sessions.size).toBe(1);
    expect(await orders()).toEqual(['completed']);
  });

  it('leads to the payment check on the next try when the other payment waits for the bank', async () => {
    const { email, first, held, second, pair } = await overtaken('beforeCreate');
    stripe.sessions.get(second)!.payment_intent = { status: 'requires_action' };
    held.open();
    expect(await first).toMatchObject(expiredAnswer);
    expect(await open(email)).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION',
      cardSession: { clientSecret: second, bindingToken: pair.bindingToken } } });
    expect(openSessions()).toEqual([second]);
    expect(await orders()).toEqual(['pending']);
  });

  it('leaves one order waiting when Stripe cannot close the refused session', async () => {
    const { first, held, second } = await overtaken('beforeCreate');
    vi.spyOn(fakeStripe.checkout.sessions, 'retrieve').mockRejectedValue(new Error('offline'));
    held.open();
    const answer = await first;
    expect(answer).toMatchObject(expiredAnswer);
    expect(answer.body.clientSecret).toBeUndefined();
    const { data } = await db.from('payment_transactions').select('session_id').eq('product_id', productId).eq('status', 'pending').throwOnError();
    expect(data).toEqual([{ session_id: second }]);
  });

  it('waits for an order that is just being saved, then closes it', async () => {
    await product();
    const email = await signIn();
    let started!: () => void, commit!: () => void;
    const saving = new Promise<void>(resolve => { started = resolve; });
    stripe.saveOver = (order, lines) => new Promise((resolve, reject) => {
      const client = spawn('docker', psql);
      client.stdout.once('data', () => started());
      client.on('close', code => code ? reject(new Error('Order not saved')) : resolve());
      client.stdin.write(`BEGIN; SELECT public.place_order($o$${JSON.stringify(order)}$o$::jsonb, $o$${JSON.stringify(lines)}$o$::jsonb)->>'success';\n`);
      commit = () => client.stdin.end('COMMIT;\n');
    });
    const first = open(email);
    await saving;
    let answered = false;
    const second = open(email).finally(() => { answered = true; });
    try {
      await expect.poll(() => answered || sql(`SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query ILIKE '%claim_checkout%'`) === '1',
        { timeout: 10_000 }).toBe(true);
      expect(answered).toBe(false);
    } finally { commit(); }
    await first;
    const latest = await second;
    expect(latest.status).toBe(200);
    expect(openSessions()).toEqual([idOf(latest)]);
    expect(await orders()).toEqual(['abandoned', 'pending']);
  });

  /** A price or a code with `left` uses. */
  async function limited(kind: string, left: number) {
    await product(kind === 'sale' ? { sale_price: 60, sale_quantity_limit: left } : {});
    if (kind === 'sale') return {};
    const code = `W541-${crypto.randomUUID().toUpperCase()}`;
    couponId = (await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 10, usage_limit_global: left,
      usage_limit_per_user: left, allowed_product_ids: [productId] }).select('id').single().throwOnError()).data!.id;
    return { couponCode: code };
  }

  it.each(['sale', 'coupon'])('gives the last unit or use to exactly one of them (%s)', async kind => {
    const extra = await limited(kind, 1);
    const email = await signIn();
    const creating = stop('beforeCreate');
    const first = open(email, extra);
    await creating.reached(first);
    const holding = stop(mode === 'managed' ? 'afterHold' : 'afterPlace');
    const otherCreating = stop('beforeCreate');
    const second = open(email, extra);
    await otherCreating.reached(second);
    creating.open();
    if (!await holding.reached(first)) holding.open();
    // The second one may be refused the unit and be about to close its session.
    const closing = stop('afterAccessCheck');
    vi.spyOn(fakeStripe.checkout.sessions, 'retrieve').mockImplementationOnce(async id => {
      await stripe.stops.afterAccessCheck.shift()?.();
      return stripe.sessions.get(id)!;
    });
    otherCreating.open();
    await closing.reached(second);
    holding.open();
    await Promise.race([first, second]);
    closing.open();
    const answers = await Promise.all([first, second]);
    expect(answers.map(answer => answer.status).sort()).toEqual([200, 409]);
    const winner = idOf(answers.find(answer => answer.status === 200)!);
    expect(openSessions()).toEqual([winner]);
    expect(await holds()).toEqual(mode === 'managed' ? [winner] : []);
  });

  if (mode === 'managed') it.each(['sale', 'coupon'])('leaves the last unit or use to the checkout that closed the other one (%s)', async kind => {
    const extra = await limited(kind, 1);
    const email = await signIn();
    const saved = stop('afterPlace');
    const first = open(email, extra);
    await saved.reached(first);
    const otherSaved = stop('afterPlace');
    const second = open(email, extra);
    await otherSaved.reached(second);
    saved.open();
    const refused = await first;
    otherSaved.open();
    const winner = await second;
    expect([refused.status, winner.status]).toEqual([409, 200]);
    expect(refused).toMatchObject(expiredAnswer);
    expect(await holds()).toEqual([idOf(winner)]);
    await expectPayable(winner, email);
  });

  it.each(['sale', 'coupon'])('takes no unit or use for an order closed meanwhile (%s)', async kind => {
    const extra = await limited(kind, 2);
    const email = await signIn();
    const held = stop('afterPlace');
    const first = open(email, extra);
    await held.reached(first);
    const second = await open(email, extra);
    expect(second.status).toBe(200);
    held.open();
    const closed = [...stripe.sessions.keys()].find(id => id !== idOf(second))!;
    if (mode === 'managed') expect(await first).toMatchObject(expiredAnswer);
    // On the product page "Pay" takes the hold.
    await first;
    const hold = (id: string) => holdCheckout(db as never, { sessionId: id, productId, couponId: couponId ?? null, quantity: 1,
      unitPrice: kind === 'sale' ? 60 : 100, currency: 'PLN', email, source: null, expiresAt: Math.floor(Date.now() / 1000) + 600 });
    expect(await hold(closed)).toEqual({ ok: false, reason: 'closed' });
    expect(await hold(idOf(second))).toEqual({ ok: true, limited: true });
    expect(await holds()).toEqual([idOf(second)]);
  });
});

describe('free access with a coupon next to a card checkout', () => {
  async function freeCoupon() {
    await createProduct();
    const code = `W541-${crypto.randomUUID().toUpperCase()}`;
    couponId = (await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 100, allowed_product_ids: [productId] })
      .select('id').single().throwOnError()).data!.id;
    return { email: await signIn(), couponCode: code };
  }
  const access = async () => (await db.from('user_product_access').select('id').eq('product_id', productId).throwOnError()).data!.length;

  it('checks a guest payment before granting free access after sign-in', async () => {
    const { email, couponCode } = await freeCoupon();
    const buyer = stripe.user;
    stripe.user = null;
    const { id } = await startPayment(email);
    stripe.user = buyer;
    expect(await card(email, { couponCode })).toMatchObject({ status: 409,
      body: { code: 'CHECKOUT_PAYMENT_PENDING', cardSession: { clientSecret: id } } });
    expect(await access()).toBe(0);
  });

  it('saves no card order after the access was given', async () => {
    const { email, couponCode } = await freeCoupon();
    const held = stop('beforeCreate');
    const paid = card(email);
    await held.reached(paid);
    expect(await card(email, { couponCode })).toMatchObject({ status: 200, body: { freeAccess: true } });
    held.open();
    expect(await paid).toMatchObject(expiredAnswer);
    expect(openSessions()).toEqual([]);
    expect(await orders()).toEqual([]);
    expect(await access()).toBe(1);
  });

  it('gives no access once a card checkout opened after it', async () => {
    const { email, couponCode } = await freeCoupon();
    const held = stop('beforeFreeGrant');
    const free = card(email, { couponCode });
    await held.reached(free);
    const paid = await card(email);
    expect(paid.status).toBe(200);
    held.open();
    expect(await free).toMatchObject(expiredAnswer);
    expect(await access()).toBe(0);
    expect(openSessions()).toEqual([idOf(paid)]);
    expect((await db.from('coupons').select('current_usage_count').eq('id', couponId!).single().throwOnError()).data!.current_usage_count).toBe(0);
  });
});

describe('the checkout claim', () => {
  const claims = () => sql(`SELECT count(*) FROM private.checkout_claims WHERE product_id='${productId}'`);

  it('is one row per account and product, gone with either of them', async () => {
    await createProduct();
    const email = await signIn();
    for (let i = 0; i < 3; i++) expect((await card(email)).status).toBe(200);
    expect(claims()).toBe('1');
    const other = await signIn();
    expect((await card(other)).status).toBe(200);
    stripe.user = null;
    expect((await card(address())).status).toBe(200);
    expect(claims()).toBe('2');
    await db.from('payment_transactions').delete().eq('product_id', productId).throwOnError();
    await db.auth.admin.deleteUser(accounts.pop()!);
    expect(claims()).toBe('1');
    await db.from('products').delete().eq('id', productId).throwOnError();
    expect(claims()).toBe('0');
  });

  it('is out of reach for visitors and signed-in buyers', async () => {
    await createProduct();
    const email = address();
    const { data } = await db.auth.admin.createUser({ email, password: 'Checkout-claim-1', email_confirm: true });
    accounts.push(data.user!.id);
    const buyer = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    expect((await buyer.auth.signInWithPassword({ email, password: 'Checkout-claim-1' })).error).toBeNull();
    for (const client of [anon, buyer]) {
      const { error } = await client.rpc('claim_checkout', { p_user_id: data.user!.id, p_product_id: productId });
      expect(error?.code).toBe('42501');
    }
    expect(sql(`SELECT bool_or(has_table_privilege(r, 'private.checkout_claims', p)) FROM unnest(ARRAY['anon','authenticated']) r,
      unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p`)).toBe('f');
    expect(sql(`SELECT relrowsecurity FROM pg_class WHERE oid='private.checkout_claims'::regclass`)).toBe('t');
  });
});
