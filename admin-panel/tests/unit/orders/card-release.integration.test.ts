/**
 * Ordering again over the tab's own card session: what that session holds (seat, coupon use) is the buyer's own.
 * Real database and routes; Stripe is a stub.
 * @see src/lib/stripe/checkout-expiration.ts
 */
import { AuthRetryableFetchError, AuthSessionMissingError, createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const anon = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
const stripe = vi.hoisted(() => ({ sessions: new Map<string, Record<string, unknown>>(), down: false,
  authError: null as Error | null, user: null as null | { id: string; email: string },
  /** One-shot stops of a request: before its session is created, and right after its order is saved. */
  beforeCreate: [] as (() => Promise<void>)[], afterPlace: [] as ((sessionId: string) => Promise<void>)[] }));
const fakeStripe = { checkout: { sessions: {
  create: async (params: Record<string, unknown>) => {
    await stripe.beforeCreate.shift()?.();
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
    const placed = await actual.placeOrder(...args);
    await stripe.afterPlace.shift()?.(args[1].session_id!);
    return placed;
  } };
});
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
import { GET as availability } from '@/app/api/public/products/[slug]/availability/route';
import { SALE_UNITS_CODE } from '@/lib/checkout/sale-units';
import { ProductValidationService } from '@/lib/services/product-validation';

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
  stripe.beforeCreate.length = stripe.afterPlace.length = 0;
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
async function signIn() {
  const email = address();
  const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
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

/** Holds one request where it is queued; `arrived` resolves once it waits there. */
function stop(queue: (() => Promise<void>)[]) {
  let reached!: () => void, open!: () => void;
  const arrived = new Promise<void>(resolve => { reached = resolve; });
  const opened = new Promise<void>(resolve => { open = resolve; });
  queue.push(() => { reached(); return opened; });
  return { arrived, open };
}
const secretId = (secret: string) => secret.split('_secret_')[0];
const openSessions = () => [...stripe.sessions.values()].filter(session => session.status === 'open').map(session => session.id);
const expiredAnswer = { status: 409, body: { code: 'checkout_session_expired' } };

describe('two card checkouts of one account at the same moment', () => {
  it.each(['direct', 'managed'])('hands out one payable session when both orders are saved before either is checked (%s)', async mode => {
    const { data: shop } = await db.from('shop_config').select('id, managed_payments_enabled').single().throwOnError();
    if (mode === 'managed') await db.from('shop_config').update({ managed_payments_enabled: true }).eq('id', shop!.id).throwOnError();
    try {
      await createProduct(mode === 'managed' ? { sales_mode: 'managed', stripe_tax_code: 'txcd_10103001', checkout_profile: null } : {});
      const email = await signIn();
      let saved = 0, meet!: () => void;
      const both = new Promise<void>(resolve => { meet = resolve; });
      const wait = async () => { if (++saved === 2) meet(); await both; };
      stripe.afterPlace.push(wait, wait);
      const answers = await Promise.all([card(email, { termsAccepted: true }), card(email, { termsAccepted: true })]);
      const [winner, loser] = [...answers].sort((a, b) => a.status - b.status);
      expect(winner.status).toBe(200);
      expect(loser).toMatchObject(expiredAnswer);
      expect(loser.body.clientSecret).toBeUndefined();
      expect(openSessions()).toEqual([secretId(winner.body.clientSecret)]);
      expect(await orders()).toEqual(['abandoned', 'pending']);
    } finally {
      await db.from('shop_config').update({ managed_payments_enabled: shop!.managed_payments_enabled }).eq('id', shop!.id).throwOnError();
    }
  });

  /** A passed the first check and waits to create its session; B opens its checkout meanwhile. */
  async function overtaken() {
    await createProduct();
    const email = await signIn();
    const held = stop(stripe.beforeCreate);
    const first = card(email);
    await held.arrived;
    const second = await card(email);
    expect(second.status).toBe(200);
    return { first, held, second, secondId: secretId(second.body.clientSecret) };
  }

  it('closes its own session when a newer order was saved, though it is checked last', async () => {
    const { first, held, secondId } = await overtaken();
    stripe.afterPlace.push(async id => {
      await db.from('payment_transactions').update({ created_at: '2020-01-01T00:00:00Z' }).eq('session_id', id).throwOnError();
    });
    held.open();
    expect(await first).toMatchObject(expiredAnswer);
    expect(openSessions()).toEqual([secondId]);
    expect(await orders()).toEqual(['abandoned', 'pending']);
  });

  it('closes the earlier form when its own order is the newest', async () => {
    const { first, held } = await overtaken();
    held.open();
    const answer = await first;
    expect(answer.status).toBe(200);
    expect(openSessions()).toEqual([secretId(answer.body.clientSecret)]);
    expect(await orders()).toEqual(['abandoned', 'pending']);
  });

  it('closes its own session when the other payment already waits for the bank', async () => {
    const { first, held, second, secondId } = await overtaken();
    stripe.sessions.get(secondId)!.payment_intent = { status: 'requires_action' };
    held.open();
    expect(await first).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION',
      cardSession: { clientSecret: secondId, bindingToken: second.body.bindingToken } } });
    expect(openSessions()).toEqual([secondId]);
    expect(await orders()).toEqual(['abandoned', 'pending']);
  });

  it('closes its own session when Stripe cannot confirm the other one', async () => {
    const { first, held, secondId } = await overtaken();
    vi.spyOn(fakeStripe.checkout.sessions, 'retrieve').mockRejectedValueOnce(new Error('offline'));
    held.open();
    expect((await first).status).toBe(503);
    expect(openSessions()).toEqual([secondId]);
    expect(await orders()).toEqual(['abandoned', 'pending']);
  });
});
