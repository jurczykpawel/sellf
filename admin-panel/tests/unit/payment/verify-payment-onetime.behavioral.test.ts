/**
 * BEHAVIORAL tests for the SUCCESS-REDIRECT capture path: verifyPaymentSession / verifyPaymentIntent.
 *
 * This is the twin of tests/unit/webhooks/onetime-payment-handlers.behavioral.test.ts. Where the
 * webhook is the primary capture path, these two functions are the secondary one — invoked on the
 * client success redirect (/api/verify-payment) so access + tax snapshot land even if the webhook
 * is delayed. Both are EXPORTED, so we call them directly against the REAL local Supabase stack
 * (real RPC, real issueLicense-free completion, real captureAndPersistOrderTax, real payload
 * builder), mocking only the outermost boundary:
 *   - @/lib/stripe/server              → getStripeServer returns a per-test Stripe shim
 *   - @/lib/services/product-validation → validateEmail → true (disposable-domain check has own tests)
 *   - WebhookService.trigger            → spied per test (assert purchase.completed; no real send)
 *
 * Closes the last source-guard-only gap flagged in the coverage audit (verify-payment.ts wiring).
 *
 * Run: bun run test:unit -- tests/unit/payment/verify-payment-onetime.behavioral.test.ts
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { User } from '@supabase/supabase-js';
import { deleteChecked, deleteBundleItemsFor, deleteAuthUsers } from '../../helpers/db-cleanup';

const h = vi.hoisted(() => ({ stripe: null as unknown as Stripe }));

vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: vi.fn(async () => h.stripe),
  verifyWebhookSignature: vi.fn(),
}));

vi.mock('@/lib/services/product-validation', () => ({
  ProductValidationService: {
    validateEmail: vi.fn(async () => true),
    validateEmailFormat: () => true,
  },
}));

// Enable the Pro license-issuance feature only (its own gate is tested in license-keys/issue-pro-gate).
// Everything else stays at the real (free) tier — non-licensed products behave exactly as before:
// issueLicense still returns null at the product check unless issue_license_on_purchase is set.
// Mirrors the webhook twin suite so the bundle-license assertion is meaningful.
vi.mock('@/lib/license/resolve', async (orig) => {
  const actual = await orig<typeof import('@/lib/license/resolve')>();
  return { ...actual, checkFeature: vi.fn(async (feature: string) => feature === 'license-key-issuance') };
});

import { verifyPaymentSession, verifyPaymentIntent, mapVerifiedPaymentToStatus } from '@/lib/payment/verify-payment';
import * as adminModule from '@/lib/supabase/admin';
import { WebhookService } from '@/lib/services/webhook-service';
import { ProductValidationService } from '@/lib/services/product-validation';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';
import bookedGuestCheckout from '../../fixtures/stripe/guest-subscription-booked-checkout.json';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const hasSupabase = !!SUPABASE_URL && !!SERVICE_ROLE_KEY;
const db = hasSupabase ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY) : null;

const createdProductIds: string[] = [];
const createdEmails: string[] = [];
const createdAuthUserIds: string[] = [];
const createdSellerIds: string[] = [];

beforeAll(() => {
  if (!hasSupabase) console.warn('[verify-payment-onetime.behavioral] Skipping — requires Supabase env');
});

afterAll(async () => {
  if (!db) return;
  if (createdEmails.length > 0) {
    await deleteChecked('guest_purchases', db.from('guest_purchases').delete().in('customer_email', createdEmails));
  }
  if (createdProductIds.length > 0) {
    // Bundle links must go first — component_product_id is ON DELETE RESTRICT.
    await deleteBundleItemsFor(db, createdProductIds);
    await deleteChecked('issued_licenses', db.from('issued_licenses').delete().in('product_id', createdProductIds));
    await deleteChecked('payment_line_items', db.from('payment_line_items').delete().in('product_id', createdProductIds));
    await deleteChecked('user_product_access', db.from('user_product_access').delete().in('product_id', createdProductIds));
    await deleteChecked('payment_transactions', db.from('payment_transactions').delete().in('product_id', createdProductIds));
    await deleteChecked('order_bumps', db.from('order_bumps').delete().in('main_product_id', createdProductIds));
    await deleteChecked('products', db.from('products').delete().in('id', createdProductIds));
  }
  if (createdSellerIds.length > 0) {
    await deleteChecked('seller_license_keys', db.from('seller_license_keys').delete().in('seller_id', createdSellerIds));
  }
  await deleteAuthUsers(db, createdAuthUserIds);
});

let triggerSpy: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  h.stripe = makeStripeShim();
  triggerSpy = vi.spyOn(WebhookService, 'trigger').mockImplementation(async () => {});
  // Reset the completion RPC's 100/hour counter — both the per-identifier row AND the shared
  // global anti-spoof bucket (global_process_stripe_payment_completion) — for deterministic
  // isolation (see the webhook twin suite). Without this, high-volume completion tests trip it.
  if (db) await db.from('rate_limits').delete().like('function_name', '%process_stripe_payment_completion');
});
afterEach(() => triggerSpy.mockRestore());

let SEQ = 0;
function uniq(p: string): string {
  SEQ += 1;
  return `${p}_${Date.now()}_${SEQ}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Stripe shim. `session` is returned by checkout.sessions.retrieve (used BOTH by the verify fn
 * and by capture), so it carries verify fields AND tax fields. Net = amount_total − amount_tax.
 */
function makeStripeShim(opts: {
  session?: Record<string, unknown> | null;
  paymentIntent?: Record<string, unknown> | null;
  sessionsByPI?: Array<Record<string, unknown>>;
  lineItems?: unknown[];
  listThrows?: boolean;
  lineItemsThrows?: boolean;
  /** checkout.sessions.retrieve throws: 'invalid' → StripeInvalidRequestError, 'other' → generic. */
  sessionRetrieveThrows?: 'invalid' | 'other';
  /** paymentIntents.retrieve throws. */
  piRetrieveThrows?: 'invalid' | 'other';
} = {}): Stripe {
  // 'session' in opts distinguishes an explicit null (→ Stripe "not found") from "not provided".
  const session = 'session' in opts ? opts.session : {
    id: 'cs_shim',
    status: 'complete',
    payment_status: 'paid',
    mode: 'payment',
    currency: 'usd',
    amount_total: 1000,
    amount_subtotal: 1000,
    total_details: { amount_tax: 230 }, // → net = 1000 − 230 = 770
    automatic_tax: { enabled: false },
    created: Math.floor(Date.now() / 1000),
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  };
  const throwStripe = (kind: 'invalid' | 'other') => {
    if (kind === 'invalid') throw { type: 'StripeInvalidRequestError', message: 'No such resource' };
    throw new Error('stripe boom');
  };
  return {
    checkout: {
      sessions: {
        retrieve: vi.fn(async () => {
          if (opts.sessionRetrieveThrows) throwStripe(opts.sessionRetrieveThrows);
          return session;
        }),
        listLineItems: vi.fn(async () => {
          if (opts.lineItemsThrows) throw new Error('stripe listLineItems failed');
          return { data: opts.lineItems ?? [] };
        }),
        list: vi.fn(async () => {
          if (opts.listThrows) throw new Error('stripe sessions.list failed');
          return { data: opts.sessionsByPI ?? [] };
        }),
      },
    },
    paymentIntents: {
      retrieve: vi.fn(async () => {
        if (opts.piRetrieveThrows) throwStripe(opts.piRetrieveThrows);
        return opts.paymentIntent;
      }),
    },
  } as unknown as Stripe;
}

async function createProduct(over: Record<string, unknown> = {}): Promise<{ id: string; slug: string }> {
  const slug = uniq('p');
  const { data, error } = await db!
    .from('products')
    .insert({ slug, name: 'Verify Behavioral Product', price: 10, currency: 'usd', is_active: true, ...over })
    .select('id, slug')
    .single();
  if (error || !data) throw new Error(`createProduct failed: ${error?.message}`);
  createdProductIds.push(data.id);
  return data;
}

async function seedPendingTx(args: {
  sessionId: string;
  productId: string;
  email: string;
  pi?: string | null;
  userId?: string | null;
  status?: 'pending' | 'completed';
}): Promise<string> {
  const { data, error } = await db!
    .from('payment_transactions')
    .insert({
      session_id: args.sessionId,
      product_id: args.productId,
      customer_email: args.email,
      amount: 1000,
      currency: 'usd',
      stripe_payment_intent_id: args.pi ?? null,
      user_id: args.userId ?? null,
      status: args.status ?? 'pending',
    })
    .select('id')
    .single();
  if (error || !data) throw new Error(`seedPendingTx failed: ${error?.message}`);
  return data.id;
}

async function createAuthUser(email: string, confirmed = true): Promise<string> {
  const { data, error } = await db!.auth.admin.createUser({ email, email_confirm: confirmed });
  if (error || !data?.user) throw new Error(`createAuthUser failed: ${error?.message}`);
  createdAuthUserIds.push(data.user.id);
  return data.user.id;
}

async function createBump(mainProductId: string): Promise<{ id: string; slug: string }> {
  const bump = await createProduct({ price: 0 });
  const { error } = await db!.from('order_bumps').insert({
    main_product_id: mainProductId,
    bump_product_id: bump.id,
    bump_title: 'Test Bump',
    bump_price: 0,
    is_active: true,
  });
  if (error) throw new Error(`createBump link failed: ${error.message}`);
  return bump;
}

async function hasAccess(userId: string, productId: string): Promise<boolean> {
  const { data } = await db!
    .from('user_product_access')
    .select('id')
    .eq('user_id', userId)
    .eq('product_id', productId);
  return (data ?? []).length > 0;
}

async function fetchTx(sessionId: string) {
  const { data } = await db!
    .from('payment_transactions')
    .select('id, status, net_total, tax_total, tax_snapshot_status')
    .eq('session_id', sessionId)
    .maybeSingle();
  return data;
}

function bumpLineItem(productId: string) {
  return { price: { product: { metadata: { is_bump: 'true', product_id: productId } } } };
}

function asUser(id: string, email: string): User {
  return { id, email } as User;
}

function purchaseCalls() {
  return triggerSpy.mock.calls.filter(([e]) => e === 'purchase.completed');
}

// ==============================================================================================
describe.skipIf(!hasSupabase)('verifyPaymentSession — success-redirect capture', () => {
  it('invalid session id → error', async () => {
    const r = await verifyPaymentSession('');
    expect(r.status).toBe('error');
    expect(r.error).toBe('Invalid session ID');
  });

  it('HAPPY guest: completes tx, captures tax, threads snapshot into payload, fires purchase.completed once', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });

    h.stripe = makeStripeShim({
      session: {
        id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd',
        amount_total: 1000, amount_subtotal: 1000, total_details: { amount_tax: 230 },
        automatic_tax: { enabled: false }, payment_intent: pi,
        customer_details: { email }, customer_email: email,
        metadata: { product_id: product.id }, created: 1, expires_at: 2,
      },
    });

    const r = await verifyPaymentSession(cs);
    expect(r.error).toBeUndefined();

    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('completed');
    expect(tx?.net_total).toBe(770); // 1000 − 230
    expect(tx?.tax_total).toBe(230);
    expect(tx?.tax_snapshot_status).not.toBe('unavailable');

    const calls = purchaseCalls();
    expect(calls).toHaveLength(1);
    const payload = calls[0]?.[1] as { product?: { id?: string }; order?: { netTotal?: number; taxTotal?: number } };
    expect(payload?.product?.id).toBe(product.id);
    expect(payload?.order?.netTotal).toBe(770);
    expect(payload?.order?.taxTotal).toBe(230);
  });

  it('HAPPY registered: grants user_product_access', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });

    h.stripe = makeStripeShim({
      session: {
        id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd',
        amount_total: 1000, amount_subtotal: 1000, total_details: { amount_tax: 230 },
        automatic_tax: { enabled: false }, payment_intent: pi,
        customer_details: { email }, customer_email: email,
        metadata: { product_id: product.id, user_id: userId }, created: 1, expires_at: 2,
      },
    });

    const r = await verifyPaymentSession(cs, asUser(userId, email));
    expect(r.error).toBeUndefined();
    expect(await hasAccess(userId, product.id)).toBe(true);
    expect((await fetchTx(cs))?.status).toBe('completed');
  });

  it('cached/idempotent (already completed): cache hit, no duplicate webhook', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId, status: 'completed' });
    await db!.from('user_product_access').insert({ user_id: userId, product_id: product.id });

    const r = await verifyPaymentSession(cs, asUser(userId, email));
    expect(r.status).toBe('complete');
    expect(r.access_granted).toBe(true);
    expect(purchaseCalls()).toHaveLength(0); // cache short-circuits before any webhook
  });

  it('missing product_id in session metadata → error, no completion', async () => {
    const cs = uniq('cs');
    const email = uniq('guest') + '@example.com';
    h.stripe = makeStripeShim({
      session: {
        id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd',
        amount_total: 1000, amount_subtotal: 1000, customer_details: { email }, customer_email: email,
        metadata: {}, created: 1, expires_at: 2,
      },
    });
    const r = await verifyPaymentSession(cs);
    expect(r.access_granted).toBe(false);
    expect(r.error).toMatch(/Product ID missing/);
  });

  it('RPC rejects (unknown product) → access not granted, error surfaced', async () => {
    const cs = uniq('cs');
    const email = uniq('guest') + '@example.com';
    h.stripe = makeStripeShim({
      session: {
        id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd',
        amount_total: 1000, amount_subtotal: 1000, customer_details: { email }, customer_email: email,
        metadata: { product_id: '00000000-0000-0000-0000-000000000000' }, created: 1, expires_at: 2,
      },
    });
    const r = await verifyPaymentSession(cs);
    expect(r.access_granted).toBe(false);
    expect(r.error).toBeTruthy();
    expect(purchaseCalls()).toHaveLength(0);
  });

  it('subscription mode (logged in) waits for a saved receipt without a one-time RPC/webhook', async () => {
    const cs = uniq('cs');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    h.stripe = makeStripeShim({
      session: {
        id: cs, status: 'complete', payment_status: 'paid', mode: 'subscription', currency: 'usd',
        amount_total: 4900, customer_details: { email }, customer_email: email,
        metadata: { product_id: 'whatever', user_id: userId }, created: 1, expires_at: 2,
      },
    });
    const r = await verifyPaymentSession(cs, asUser(userId, email));
    expect(r.access_granted).toBe(false);
    expect(r.scenario).toBe('subscription');
    expect(purchaseCalls()).toHaveLength(0);
  });

  it('truncated bump metadata recovered from Stripe line items → bumps granted (registered)', async () => {
    const product = await createProduct();
    const b1 = await createBump(product.id);
    const b2 = await createBump(product.id);
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });

    h.stripe = makeStripeShim({
      session: {
        id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd',
        amount_total: 1000, amount_subtotal: 1000, total_details: { amount_tax: 0 },
        automatic_tax: { enabled: false }, payment_intent: pi,
        customer_details: { email }, customer_email: email,
        metadata: { product_id: product.id, user_id: userId, bump_count: '2' }, created: 1, expires_at: 2,
      },
      lineItems: [bumpLineItem(b1.id), bumpLineItem(b2.id)],
    });

    const r = await verifyPaymentSession(cs, asUser(userId, email));
    expect(r.error).toBeUndefined();
    expect(await hasAccess(userId, b1.id)).toBe(true);
    expect(await hasAccess(userId, b2.id)).toBe(true);
  });
});

// ==============================================================================================
describe.skipIf(!hasSupabase)('verifyPaymentIntent — success-redirect capture (direct PI flow)', () => {
  function piShim(cs: string, over: Record<string, unknown> = {}) {
    return makeStripeShim({
      paymentIntent: {
        id: over.id ?? 'pi_x',
        status: 'succeeded',
        amount: 1000,
        currency: 'usd',
        receipt_email: over.receipt_email,
        metadata: over.metadata ?? {},
        created: 1,
      },
      sessionsByPI: [{ id: cs, amount_subtotal: 1000 }],
      session: {
        id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd',
        amount_total: 1000, amount_subtotal: 1000, total_details: { amount_tax: 230 },
        automatic_tax: { enabled: false }, created: 1, expires_at: 2,
      },
      listThrows: over.listThrows as boolean | undefined,
    });
  }

  it('invalid payment intent id → error', async () => {
    const r = await verifyPaymentIntent('');
    expect(r.status).toBe('error');
    expect(r.error).toBe('Invalid payment intent ID');
  });

  it('HAPPY: completes tx, captures tax via PI→session, threads snapshot, fires purchase.completed once', async () => {
    const product = await createProduct();
    const cs = uniq('cs'); // tx.session_id is the cs_ id (capture resolves it from the PI)
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });

    h.stripe = piShim(cs, { id: pi, receipt_email: email, metadata: { product_id: product.id } });

    const r = await verifyPaymentIntent(pi, null);
    expect(r.error).toBeUndefined();

    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('completed');
    expect(tx?.net_total).toBe(770);
    expect(tx?.tax_total).toBe(230);

    const calls = purchaseCalls();
    expect(calls).toHaveLength(1);
    const payload = calls[0]?.[1] as { order?: { netTotal?: number; taxTotal?: number } };
    expect(payload?.order?.netTotal).toBe(770);
    expect(payload?.order?.taxTotal).toBe(230);
  });

  it('binds the order only to its owner: a caller whose id differs from the order user_id is refused before completion', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const ownerEmail = uniq('owner') + '@example.com';
    const otherEmail = uniq('other') + '@example.com';
    createdEmails.push(ownerEmail, otherEmail);
    const ownerId = await createAuthUser(ownerEmail);
    const otherId = await createAuthUser(otherEmail);
    await seedPendingTx({ sessionId: cs, productId: product.id, email: ownerEmail, pi });

    h.stripe = piShim(cs, {
      id: pi, receipt_email: ownerEmail,
      metadata: { product_id: product.id, user_id: ownerId, needs_invoice: 'true', nip: '1234567890', company_name: 'Owner Ltd' },
    });

    const r = await verifyPaymentIntent(pi, asUser(otherId, otherEmail));
    expect(r.error).toBe('Session does not belong to current user');
    expect(r.access_granted).toBeFalsy();
    expect((await fetchTx(cs))?.status).toBe('pending');
    expect(await hasAccess(otherId, product.id)).toBe(false);
    const { data: profile } = await db!.from('profiles').select('tax_id, company_name').eq('id', otherId).maybeSingle();
    expect(profile?.tax_id ?? null).toBeNull();
    expect(profile?.company_name ?? null).toBeNull();
    expect(purchaseCalls()).toHaveLength(0);
  });

  it('uses the owning Checkout Session user_id when the PaymentIntent carries none', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const ownerEmail = uniq('owner') + '@example.com';
    const otherEmail = uniq('other') + '@example.com';
    createdEmails.push(ownerEmail, otherEmail);
    const ownerId = await createAuthUser(ownerEmail);
    const otherId = await createAuthUser(otherEmail);
    await seedPendingTx({ sessionId: cs, productId: product.id, email: ownerEmail, pi });

    const shim = piShim(cs, { id: pi, receipt_email: ownerEmail, metadata: { product_id: product.id } });
    (shim.checkout.sessions.list as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: cs, amount_subtotal: 1000, metadata: { product_id: product.id, user_id: ownerId } }],
    });
    h.stripe = shim;

    const r = await verifyPaymentIntent(pi, asUser(otherId, otherEmail));
    expect(r.error).toBe('Session does not belong to current user');
    expect((await fetchTx(cs))?.status).toBe('pending');
    expect(await hasAccess(otherId, product.id)).toBe(false);
  });

  it('refuses a caller whose email differs from the buyer email when the order has no user_id', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const buyerEmail = uniq('buyer') + '@example.com';
    const otherEmail = uniq('other') + '@example.com';
    createdEmails.push(buyerEmail, otherEmail);
    const otherId = await createAuthUser(otherEmail);
    await seedPendingTx({ sessionId: cs, productId: product.id, email: buyerEmail, pi });

    h.stripe = piShim(cs, { id: pi, receipt_email: buyerEmail, metadata: { product_id: product.id } });

    const r = await verifyPaymentIntent(pi, asUser(otherId, otherEmail));
    expect(r.error).toBe('Session does not belong to current user');
    expect((await fetchTx(cs))?.status).toBe('pending');
    expect(await hasAccess(otherId, product.id)).toBe(false);
  });

  it('grants the order to the signed-in owner whose id matches the order user_id', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const ownerEmail = uniq('owner') + '@example.com';
    createdEmails.push(ownerEmail);
    const ownerId = await createAuthUser(ownerEmail);
    await seedPendingTx({ sessionId: cs, productId: product.id, email: ownerEmail, pi });

    h.stripe = piShim(cs, { id: pi, receipt_email: ownerEmail, metadata: { product_id: product.id, user_id: ownerId } });

    const r = await verifyPaymentIntent(pi, asUser(ownerId, ownerEmail));
    expect(r.error).toBeUndefined();
    expect(r.access_granted).toBe(true);
    expect(await hasAccess(ownerId, product.id)).toBe(true);
  });

  it('missing product_id/email → error', async () => {
    h.stripe = makeStripeShim({
      paymentIntent: { id: 'pi_missing', status: 'succeeded', amount: 1000, currency: 'usd', metadata: {} },
    });
    const r = await verifyPaymentIntent('pi_missing');
    expect(r.access_granted).toBe(false);
    expect(r.error).toMatch(/Product ID missing|Customer email missing/);
  });

  it('RPC rejects (unknown product) → access not granted, error surfaced', async () => {
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    h.stripe = piShim(cs, { id: pi, receipt_email: email, metadata: { product_id: '00000000-0000-0000-0000-000000000000' } });
    const r = await verifyPaymentIntent(pi, null);
    expect(r.access_granted).toBe(false);
    expect(r.error).toBeTruthy();
    expect(purchaseCalls()).toHaveLength(0);
  });

  it('owner session lookup failure keeps the pending transaction', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });

    // sessions.list throws (amount_subtotal lookup) — capture still resolves via the cs_ session_id.
    h.stripe = piShim(cs, { id: pi, receipt_email: email, metadata: { product_id: product.id }, listThrows: true });

    const r = await verifyPaymentIntent(pi, null);
    expect(r.error).toBe('Failed to process payment completion');
    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('pending');
    expect(tx?.net_total).toBeNull();
    expect(tx?.tax_total).toBeNull();
  });

  it('truncated bump metadata recovered from pending-tx metadata → bumps granted (registered)', async () => {
    const product = await createProduct();
    const b1 = await createBump(product.id);
    const b2 = await createBump(product.id);
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    const txId = await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });
    await db!.from('payment_transactions')
      .update({ metadata: { bump_product_ids_full: [b1.id, b2.id] } })
      .eq('id', txId);

    h.stripe = piShim(cs, { id: pi, receipt_email: email, metadata: { product_id: product.id, bump_count: '2' } });

    const r = await verifyPaymentIntent(pi, asUser(userId, email));
    expect(r.error).toBeUndefined();
    expect(await hasAccess(userId, b1.id)).toBe(true);
    expect(await hasAccess(userId, b2.id)).toBe(true);
  });
});

// ==============================================================================================
// Additional branch coverage: ownership/mismatch guards, email validation, subscription-guest,
// session-not-found, RPC thrown-error, bump-recovery catch, and the Stripe error tails.
describe.skipIf(!hasSupabase)('verify-payment — additional branch coverage', () => {
  it('session not found (Stripe returns null) → not_found', async () => {
    h.stripe = makeStripeShim({ session: null });
    const r = await verifyPaymentSession(uniq('cs'));
    expect(r.status).toBe('not_found');
    expect(r.error).toBe('Session not found');
  });

  it('session metadata.user_id ≠ caller → ownership rejected', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const email = uniq('a') + '@example.com';
    h.stripe = makeStripeShim({ session: paidSession(cs, product.id, email, { metadata: { product_id: product.id, user_id: 'someone-else' } }) });
    const r = await verifyPaymentSession(cs, asUser('current-user', email));
    expect(r.error).toBe('Session does not belong to current user');
  });

  it('session email ≠ caller email (no matching user_id) → ownership rejected', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    h.stripe = makeStripeShim({ session: paidSession(cs, product.id, 'seller-side@example.com') });
    const r = await verifyPaymentSession(cs, asUser('u1', 'different@example.com'));
    expect(r.error).toBe('Session does not belong to current user');
  });

  it('disposable/invalid email → email_validation_failed_server_side, no completion', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('temp') + '@example.com';
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    h.stripe = makeStripeShim({ session: paidSession(cs, product.id, email, { payment_intent: pi }) });
    vi.mocked(ProductValidationService.validateEmail).mockResolvedValueOnce(false);

    const r = await verifyPaymentSession(cs);
    expect(r.access_granted).toBe(false);
    expect(r.scenario).toBe('email_validation_failed_server_side');
    expect((await fetchTx(cs))?.status).toBe('pending'); // never completed
  });

  it('subscription mode as GUEST → magic-link scenario, no one-time completion', async () => {
    const cs = uniq('cs');
    const email = uniq('guest') + '@example.com';
    h.stripe = makeStripeShim({
      session: { id: cs, status: 'complete', payment_status: 'paid', mode: 'subscription', currency: 'usd',
        amount_total: 4900, customer_details: { email }, customer_email: email, metadata: {}, created: 1, expires_at: 2 },
    });
    const r = await verifyPaymentSession(cs); // no user
    expect(r.access_granted).toBe(false);
    expect(r.is_guest_purchase).toBe(true);
    expect(r.send_magic_link).toBe(true);
    expect(r.scenario).toBe('subscription_guest');
  });

  it.each([
    ['completed', 'magic_link_sent'],
    ['refunded', 'refunded'],
    ['disputed', 'disputed'],
  ] as const)('guest subscription with a booked %s invoice shows %s', async (status, paymentStatus) => {
    const product = await createProduct({
      price: 17, currency: 'PLN', product_type: 'subscription',
      recurring_price: 17, billing_interval: 'month', billing_interval_count: 1,
    });
    const email = `${uniq('guest')}@example.com`;
    const userId = await createAuthUser(email, false);
    const invoice = `in_${crypto.randomUUID().replaceAll('-', '')}`;
    const session = {
      ...bookedGuestCheckout,
      invoice,
      customer_details: { email },
      metadata: { ...bookedGuestCheckout.metadata, product_id: product.id },
    };
    const { error } = await db!.from('payment_transactions').insert({
      session_id: invoice,
      stripe_invoice_id: invoice,
      product_id: product.id,
      user_id: userId,
      customer_email: email,
      amount: session.amount_total,
      currency: session.currency.toUpperCase(),
      status,
      fulfillment_pending: false,
    });
    expect(error).toBeNull();
    h.stripe = makeStripeShim({ session });

    const result = await verifyPaymentSession(session.id);
    expect(result.session_id).toBe(session.id);
    expect(mapVerifiedPaymentToStatus(result)).toMatchObject({ paymentStatus, accessGranted: false });
    expect(await hasAccess(userId, product.id)).toBe(false);
  });

  it('thrown RPC error (non-uuid product) → Failed to process payment', async () => {
    const cs = uniq('cs');
    const email = uniq('g') + '@example.com';
    h.stripe = makeStripeShim({ session: paidSession(cs, 'not-a-uuid', email) });
    const r = await verifyPaymentSession(cs);
    expect(r.access_granted).toBe(false);
    expect(r.error).toBe('Failed to process payment');
  });

  it('bump recovery: listLineItems throws → caught, completion proceeds (main only)', async () => {
    const product = await createProduct();
    const b1 = await createBump(product.id);
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });
    h.stripe = makeStripeShim({
      session: paidSession(cs, product.id, email, { payment_intent: pi, metadata: { product_id: product.id, user_id: userId, bump_count: '1' } }),
      lineItemsThrows: true,
    });

    const r = await verifyPaymentSession(cs, asUser(userId, email));
    expect(r.error).toBeUndefined();
    expect(await hasAccess(userId, product.id)).toBe(true);
    expect(await hasAccess(userId, b1.id)).toBe(false); // recovery failed → bump not granted, but main OK
  });

  it('cached path: completed tx owned by a DIFFERENT user → ownership rejected', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const email = uniq('owner') + '@example.com';
    createdEmails.push(email);
    const ownerId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi: uniq('pi'), userId: ownerId, status: 'completed' });

    const r = await verifyPaymentSession(cs, asUser('intruder-id', 'intruder@example.com'));
    expect(r.error).toBe('Session does not belong to current user');
  });

  it('Stripe StripeInvalidRequestError on retrieve → Invalid session ID', async () => {
    h.stripe = makeStripeShim({ sessionRetrieveThrows: 'invalid' });
    const r = await verifyPaymentSession(uniq('cs'));
    expect(r.status).toBe('invalid');
    expect(r.error).toBe('Invalid session ID');
  });

  it('generic Stripe error on retrieve → Payment verification failed', async () => {
    h.stripe = makeStripeShim({ sessionRetrieveThrows: 'other' });
    const r = await verifyPaymentSession(uniq('cs'));
    expect(r.status).toBe('error');
    expect(r.error).toBe('Payment verification failed');
  });

  // ---- verifyPaymentIntent tails ----
  it('PI not found (Stripe returns null) → not_found', async () => {
    h.stripe = makeStripeShim({ paymentIntent: null });
    const r = await verifyPaymentIntent('pi_none');
    expect(r.status).toBe('not_found');
    expect(r.error).toBe('Payment intent not found');
  });

  it('PI not succeeded → base response, no completion', async () => {
    h.stripe = makeStripeShim({ paymentIntent: { id: 'pi_proc', status: 'processing', amount: 1000, currency: 'usd', metadata: {} } });
    const r = await verifyPaymentIntent('pi_proc');
    expect(r.status).toBe('processing');
    expect(r.access_granted).toBeUndefined();
  });

  it('PI disposable/invalid email → email_validation_failed_server_side', async () => {
    const product = await createProduct();
    h.stripe = makeStripeShim({ paymentIntent: { id: 'pi_bad', status: 'succeeded', amount: 1000, currency: 'usd', receipt_email: 'temp@example.com', metadata: { product_id: product.id } } });
    vi.mocked(ProductValidationService.validateEmail).mockResolvedValueOnce(false);
    const r = await verifyPaymentIntent('pi_bad');
    expect(r.access_granted).toBe(false);
    expect(r.scenario).toBe('email_validation_failed_server_side');
  });

  it('PI thrown RPC error (non-uuid product) → Failed to process payment', async () => {
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('g') + '@example.com';
    h.stripe = makeStripeShim({
      paymentIntent: { id: pi, status: 'succeeded', amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: 'not-a-uuid' } },
      sessionsByPI: [{ id: cs, amount_subtotal: 1000 }],
    });
    const r = await verifyPaymentIntent(pi, null);
    expect(r.access_granted).toBe(false);
    expect(r.error).toBe('Failed to process payment');
  });

  it('PI StripeInvalidRequestError on retrieve → Invalid payment intent ID', async () => {
    h.stripe = makeStripeShim({ piRetrieveThrows: 'invalid' });
    const r = await verifyPaymentIntent('pi_x');
    expect(r.status).toBe('invalid');
    expect(r.error).toBe('Invalid payment intent ID');
  });

  it('PI generic Stripe error on retrieve → verification failed', async () => {
    h.stripe = makeStripeShim({ piRetrieveThrows: 'other' });
    const r = await verifyPaymentIntent('pi_x');
    expect(r.status).toBe('error');
    expect(r.error).toBe('Payment intent verification failed');
  });

  it('session not complete/paid → base response, no completion', async () => {
    const cs = uniq('cs');
    const email = uniq('g') + '@example.com';
    h.stripe = makeStripeShim({
      session: { id: cs, status: 'open', payment_status: 'unpaid', mode: 'payment', currency: 'usd',
        amount_total: 1000, customer_details: { email }, customer_email: email, metadata: {}, created: 1, expires_at: 2 },
    });
    const r = await verifyPaymentSession(cs);
    expect(r.status).toBe('open');
    expect(r.payment_status).toBe('unpaid');
    expect(r.access_granted).toBeUndefined();
  });

  it('single-bump fallback (has_bump + bump_product_id) → bump granted [session]', async () => {
    const product = await createProduct();
    const b1 = await createBump(product.id);
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });
    h.stripe = makeStripeShim({
      session: paidSession(cs, product.id, email, { payment_intent: pi, metadata: { product_id: product.id, user_id: userId, has_bump: 'true', bump_product_id: b1.id } }),
    });
    const r = await verifyPaymentSession(cs, asUser(userId, email));
    expect(r.error).toBeUndefined();
    expect(await hasAccess(userId, b1.id)).toBe(true);
  });

  it('single-bump fallback (legacy bump_product_id) → bump granted [PI]', async () => {
    const product = await createProduct();
    const b1 = await createBump(product.id);
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });
    h.stripe = makeStripeShim({
      paymentIntent: { id: pi, status: 'succeeded', amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id, bump_product_id: b1.id } },
      sessionsByPI: [{ id: cs, amount_subtotal: 1000 }],
      session: { id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd', amount_total: 1000, amount_subtotal: 1000, total_details: { amount_tax: 0 }, automatic_tax: { enabled: false }, created: 1, expires_at: 2 },
    });
    const r = await verifyPaymentIntent(pi, asUser(userId, email));
    expect(r.error).toBeUndefined();
    expect(await hasAccess(userId, b1.id)).toBe(true);
  });

  it('delivery persistence failure returns received state [session]', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('g') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    h.stripe = makeStripeShim({ session: paidSession(cs, product.id, email, { payment_intent: pi }) });
    triggerSpy.mockRejectedValueOnce(new Error('webhook down'));

    const r = await verifyPaymentSession(cs);
    expect(r.error).toBe('Failed to process payment completion');
    expect(mapVerifiedPaymentToStatus(r).paymentStatus).toBe('received');
    expect((await fetchTx(cs))?.status).toBe('completed');
  });

  it('PI delivery persistence failure returns received state', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('g') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    h.stripe = makeStripeShim({
      paymentIntent: { id: pi, status: 'succeeded', amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } },
      sessionsByPI: [{ id: cs, amount_subtotal: 1000 }],
    });
    triggerSpy.mockRejectedValueOnce(new Error('webhook down'));

    const r = await verifyPaymentIntent(pi, null);
    expect(r.error).toBe('Failed to process payment completion');
    expect(mapVerifiedPaymentToStatus(r).paymentStatus).toBe('received');
    expect((await fetchTx(cs))?.status).toBe('completed');
  });

  it('registered + invoice metadata → profile updated with company data (tax_id)', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });
    const nip = '1234567890';
    h.stripe = makeStripeShim({
      session: paidSession(cs, product.id, email, {
        payment_intent: pi,
        // The order is newer than the account's profile.
        created: Math.floor(Date.now() / 1000) + 1,
        metadata: {
          product_id: product.id, user_id: userId,
          first_name: 'Jan', last_name: 'Kowalski', full_name: 'Jan Kowalski',
          needs_invoice: 'true', nip, company_name: 'ACME', address: 'Main 1', city: 'Warsaw', postal_code: '00-001', country: 'PL',
        },
      }),
    });
    const r = await verifyPaymentSession(cs, asUser(userId, email));
    expect(r.error).toBeUndefined();
    const { data: profile } = await db!.from('profiles').select('tax_id, company_name, first_name').eq('id', userId).maybeSingle();
    expect(profile?.tax_id).toBe(nip);
    expect(profile?.company_name).toBe('ACME');
    expect(profile?.first_name).toBe('Jan');
  });
});

// ==============================================================================================
// Shared Stripe account: a payment marked by another Sellf installation is not completed here,
// exactly as the webhook skips it; this installation's own marker completes as usual.
describe.skipIf(!hasSupabase)('verify-payment — installation marker', () => {
  const FOREIGN = 'foreign-fixture-marker';
  function markedSession(cs: string, pi: string, productId: string, email: string, marker: string) {
    return {
      id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd',
      amount_total: 1000, amount_subtotal: 1000, total_details: { amount_tax: 0 },
      automatic_tax: { enabled: false }, payment_intent: pi,
      customer_details: { email }, customer_email: email,
      metadata: { product_id: productId, sellf_instance: marker }, created: 1, expires_at: 2,
    };
  }

  it('does not complete a Checkout Session that carries another installation\'s marker', async () => {
    const product = await createProduct();
    const cs = uniq('cs'); const pi = uniq('pi');
    const email = uniq('guest') + '@example.com'; createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    h.stripe = makeStripeShim({ session: markedSession(cs, pi, product.id, email, FOREIGN) });

    const r = await verifyPaymentSession(cs);
    expect(r.access_granted).toBeFalsy();
    expect(r.error).toBe('Payment belongs to another installation');
    expect((await fetchTx(cs))?.status).toBe('pending');
    expect(purchaseCalls()).toHaveLength(0);
  });

  it('completes a Checkout Session that carries this installation\'s marker', async () => {
    const product = await createProduct();
    const cs = uniq('cs'); const pi = uniq('pi');
    const email = uniq('guest') + '@example.com'; createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    h.stripe = makeStripeShim({ session: markedSession(cs, pi, product.id, email, await getStripeInstanceId()) });

    const r = await verifyPaymentSession(cs);
    expect(r.error).toBeUndefined();
    expect((await fetchTx(cs))?.status).toBe('completed');
  });

  it('does not complete a PaymentIntent whose owning session carries another installation\'s marker', async () => {
    const product = await createProduct();
    const cs = uniq('cs'); const pi = uniq('pi');
    const email = uniq('guest') + '@example.com'; createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    h.stripe = makeStripeShim({
      paymentIntent: { id: pi, status: 'succeeded', amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id }, created: 1 },
      sessionsByPI: [{ id: cs, amount_subtotal: 1000, metadata: { product_id: product.id, sellf_instance: FOREIGN } }],
      session: markedSession(cs, pi, product.id, email, FOREIGN),
    });

    const r = await verifyPaymentIntent(pi, null);
    expect(r.access_granted).toBeFalsy();
    expect(r.error).toBe('Payment belongs to another installation');
    expect((await fetchTx(cs))?.status).toBe('pending');
    expect(purchaseCalls()).toHaveLength(0);
  });
});

// ==============================================================================================
// Bundle purchase wiring via the SUCCESS-REDIRECT path (verifyPaymentSession). This path is the
// SECOND emitter of purchase.completed (the Stripe-webhook handler is the first); both are gated
// on the same idempotent completion RPC + !already_had_access guard, so whichever wins the race
// emits the event — they MUST therefore produce an identical bundle payload. This is the twin of
// the "bundle purchase wiring" block in onetime-payment-handlers.behavioral.test.ts: a completed
// bundle purchase confirmed here must emit bundleComponents[], a non-empty licenses[] for a
// licensable component, NO singular `license`, and scoping widened to the component ids.
describe.skipIf(!hasSupabase)('bundle purchase wiring → purchase.completed payload (verify-payment path)', () => {
  /** Create a seller + managed key, returning the sellerId (FKs auth.users). */
  async function createSellerWithKey(): Promise<string> {
    const sellerId = await createAuthUser(uniq('seller') + '@example.com');
    const kp = generateSellerKeypair();
    await storeSellerKey(db!, { sellerId, publicKeyPem: kp.publicKeyPem, privateKeyPem: kp.privateKeyPem, custody: 'managed' });
    createdSellerIds.push(sellerId);
    return sellerId;
  }

  /** Link a component product into a bundle via bundle_items. */
  async function linkComponent(bundleId: string, componentId: string, order: number): Promise<void> {
    const { error } = await db!.from('bundle_items').insert({
      bundle_product_id: bundleId,
      component_product_id: componentId,
      display_order: order,
    });
    if (error) throw new Error(`linkComponent failed: ${error.message}`);
  }

  it('bundle purchase via verify-payment: payload has bundleComponents[] + licenses[], no singular license, scoping incl. components', async () => {
    // Seller key shared by the licensable component (license-issuance reads product.seller_id).
    const sellerId = await createSellerWithKey();
    // The bundle itself is a product flagged is_bundle. compA issues a license; compB does not.
    const bundle = await createProduct({ is_bundle: true });
    const compA = await createProduct({ seller_id: sellerId, issue_license_on_purchase: true, license_tier: 'pro' });
    const compB = await createProduct();
    await linkComponent(bundle.id, compA.id, 0);
    await linkComponent(bundle.id, compB.id, 1);

    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: bundle.id, email, pi, userId });

    h.stripe = makeStripeShim({
      session: {
        id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd',
        amount_total: 1000, amount_subtotal: 1000, total_details: { amount_tax: 0 },
        automatic_tax: { enabled: false }, payment_intent: pi,
        customer_details: { email }, customer_email: email,
        metadata: { product_id: bundle.id, user_id: userId }, created: 1, expires_at: 2,
      },
    });

    const r = await verifyPaymentSession(cs, asUser(userId, email));
    expect(r.error).toBeUndefined();

    const calls = purchaseCalls();
    expect(calls).toHaveLength(1);

    const payload = calls.at(-1)![1] as Record<string, unknown>;
    // BREAKING: singular `license` is gone.
    expect(payload).not.toHaveProperty('license');
    // bundleComponents reflects the two linked components.
    expect(Array.isArray(payload.bundleComponents)).toBe(true);
    expect((payload.bundleComponents as unknown[]).length).toBe(2);
    const componentIds = (payload.bundleComponents as Array<{ id: string }>).map((c) => c.id).sort();
    expect(componentIds).toEqual([compA.id, compB.id].sort());
    // licenses[] carries one entry for the licensable component (compA).
    expect(Array.isArray(payload.licenses)).toBe(true);
    expect((payload.licenses as unknown[]).length).toBeGreaterThanOrEqual(1);
    const licensedIds = (payload.licenses as Array<{ productId: string }>).map((l) => l.productId);
    expect(licensedIds).toContain(compA.id);

    // Scoping arg (4th) includes the bundle AND both component ids (for product-scoped webhooks).
    const scope = calls.at(-1)![3] as string[];
    expect(scope).toEqual(expect.arrayContaining([bundle.id, compA.id, compB.id]));
  });
});


describe('paid session presentation', () => {
  it('keeps transient paid reconciliation in received state', () => {
    expect(mapVerifiedPaymentToStatus({ payment_status: 'paid', access_granted: false, error: 'Failed to process payment' } as never).paymentStatus).toBe('received');
  });
  it('shows paid data problems separately', () => {
    expect(mapVerifiedPaymentToStatus({ payment_status: 'paid', access_granted: false, reconciliation_error: 'data', error: 'Order details need review' } as never).paymentStatus).toBe('data_error');
  });
});


describe.skipIf(!hasSupabase)('paid reconciliation recovery against local DB', () => {
  it('shows received after a transient RPC failure and completes on retry', async () => {
    const product = await createProduct(); const cs = uniq('cs'); const pi = uniq('pi');
    const email = uniq('reg') + '@example.com'; createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, userId, pi: null });
    h.stripe = makeStripeShim({ session: { id: cs, mode: 'payment', status: 'complete', payment_status: 'paid', amount_total: 1000, amount_subtotal: 1000, currency: 'usd', payment_intent: pi, customer_details: { email }, metadata: { product_id: product.id, user_id: userId }, total_details: { amount_tax: 0 } } });
    const client = adminModule.createAdminClient();
    const rpcSpy = vi.spyOn(client, 'rpc').mockImplementationOnce(() => Promise.resolve({ data: null, error: { code: '40001', message: 'Please retry' } }) as never);
    const clientSpy = vi.spyOn(adminModule, 'createAdminClient').mockReturnValueOnce(client);
    try {
      const first = await verifyPaymentSession(cs, asUser(userId, email));
      expect(first.payment_status).toBe('paid');
      expect(mapVerifiedPaymentToStatus(first).paymentStatus).toBe('received');
      expect((await fetchTx(cs))?.status).toBe('pending');
    } finally { clientSpy.mockRestore(); rpcSpy.mockRestore(); }
    const next = await verifyPaymentSession(cs, asUser(userId, email));
    expect(next.access_granted).toBe(true); expect(next.error).toBeUndefined();
  });
});


  function paidSession(cs: string, productId: string, email: string, over: Record<string, unknown> = {}) {
    return {
      id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd',
      amount_total: 1000, amount_subtotal: 1000, total_details: { amount_tax: 0 },
      automatic_tax: { enabled: false }, payment_intent: 'pi_x',
      customer_details: { email }, customer_email: email,
      metadata: { product_id: productId }, created: 1, expires_at: 2, ...over,
    };
  }

describe.skipIf(!hasSupabase)('refunded order verification', () => {
  it.each(['session', 'intent'] as const)('returns a terminal refund for a paid %s without fulfilling it again', async path => {
    const product = await createProduct();
    const cs = uniq('cs'); const pi = uniq('pi');
    const email = uniq('refund') + '@example.com'; createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId, status: 'completed' });
    const { error } = await db!.from('payment_transactions').update({ status: 'refunded', refunded_amount: 1000 }).eq('session_id', cs);
    expect(error).toBeNull();
    const recorded = (await import('../../fixtures/stripe/dispute_payment_intent_won.json')).default;
    const session = paidSession(cs, product.id, email, { payment_intent: pi });
    h.stripe = makeStripeShim({ session, paymentIntent: { ...recorded, id: pi, status: 'succeeded', amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } }, sessionsByPI: [session] });
    const result = path === 'session' ? await verifyPaymentSession(cs, asUser(userId, email)) : await verifyPaymentIntent(pi, asUser(userId, email));
    expect(result.error).toBeUndefined();
    expect(result).toMatchObject({ payment_status: 'refunded' });
    expect(result.access_granted).toBe(false);
    expect(mapVerifiedPaymentToStatus(result).paymentStatus).toBe('refunded');
    expect(await hasAccess(userId, product.id)).toBe(false);
    expect((await fetchTx(cs))?.status).toBe('refunded');
    expect(purchaseCalls()).toHaveLength(0);
    expect((await verifyPaymentSession(cs, asUser('different-user', 'different@example.com'))).error).toBe('Session does not belong to current user');
  });

  it('returns only account recovery fields for another buyer intent', async () => {
    const recording = (await import('../../fixtures/stripe/dispute_payment_intent_won.json')).default;
    h.stripe = makeStripeShim({ paymentIntent: { ...recording, id: 'pi_other_buyer', status: 'succeeded', receipt_email: 'buyer-b@example.com', metadata: { product_id: crypto.randomUUID() } }, sessionsByPI: [] });
    const result = await verifyPaymentIntent('pi_other_buyer', asUser('buyer-a', 'buyer-a@example.com'));
    expect(result).toMatchObject({ error_code: 'ACCOUNT_MISMATCH', access_granted: false });
    expect(result.customer_email).toBeUndefined();
    expect(result.metadata).toBeUndefined();
  });

  it('a signed-in buyer still claims a completed guest payment through its intent', async () => {
    const product = await createProduct(), cs = uniq('cs'), pi = uniq('pi'), email = `${uniq('claim')}@example.com`;
    createdEmails.push(email);
    const buyer = await createAuthUser(email);
    const transaction = await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, status: 'completed' });
    expect((await db!.from('guest_purchases').insert({ product_id: product.id, customer_email: email, session_id: cs, transaction_amount: 1000, transaction_id: transaction })).error).toBeNull();
    expect(await hasAccess(buyer, product.id)).toBe(false);
    const recorded = (await import('../../fixtures/stripe/dispute_payment_intent_won.json')).default;
    const session = paidSession(cs, product.id, email, { payment_intent: pi });
    h.stripe = makeStripeShim({ session, paymentIntent: { ...recorded, id: pi, status: 'succeeded', amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } }, sessionsByPI: [session] });
    const result = await verifyPaymentIntent(pi, asUser(buyer, email));
    expect(result.access_granted).toBe(true);
    expect((await db!.from('payment_transactions').select('user_id').eq('session_id', cs).single()).data?.user_id).toBe(buyer);
    expect(await hasAccess(buyer, product.id)).toBe(true);
  });

});

describe.skipIf(!hasSupabase)('settled order verification', () => {
  it.each(['partially_refunded', 'disputed'])('returns the saved %s state without repeating fulfillment', async status => {
    const product = await createProduct();
    const cs = uniq('cs'); const pi = uniq('pi');
    const email = uniq('settled') + '@example.com'; createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId, status: 'completed' });
    expect((await db!.from('payment_transactions').update({ status, refunded_amount: status === 'partially_refunded' ? 100 : 0 }).eq('session_id', cs)).error).toBeNull();
    if (status === 'partially_refunded') expect((await db!.from('user_product_access').insert({ user_id: userId, product_id: product.id, access_granted_at: new Date().toISOString() })).error).toBeNull();
    h.stripe = makeStripeShim({ session: paidSession(cs, product.id, email, { payment_intent: pi }) });
    const result = await verifyPaymentSession(cs, asUser(userId, email));
    expect(result.error).toBeUndefined();
    expect(result.payment_status).toBe(status === 'partially_refunded' ? 'paid' : 'disputed');
    expect(result.access_granted).toBe(status === 'partially_refunded');
    expect(mapVerifiedPaymentToStatus(result).paymentStatus).toBe(status === 'partially_refunded' ? 'completed' : 'disputed');
    const recorded = (await import('../../fixtures/stripe/dispute_payment_intent_won.json')).default;
    const session = paidSession(cs, product.id, email, { payment_intent: pi });
    h.stripe = makeStripeShim({ session, paymentIntent: { ...recorded, id: pi, status: 'succeeded', amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } }, sessionsByPI: [session] });
    const intent = await verifyPaymentIntent(pi, asUser(userId, email));
    expect(intent.error).toBeUndefined();
    expect(intent.access_granted).toBe(status === 'partially_refunded');
    expect(mapVerifiedPaymentToStatus(intent).paymentStatus).toBe(status === 'partially_refunded' ? 'completed' : 'disputed');

    expect((await fetchTx(cs))?.status).toBe(status);
    expect(purchaseCalls()).toHaveLength(0);
    expect((await verifyPaymentSession(cs, asUser('different-user', 'different@example.com'))).error).toBe('Session does not belong to current user');
  });
});

describe.skipIf(!hasSupabase)('paid offer withdrawn before the webhook @J185', () => {
  it.each(['session', 'intent'] as const)('%s verification completes the saved order and its withdrawn bump', async path => {
    const recordedSession = (await import('../../fixtures/stripe/checkout_completed_receiver.json')).default.data.object;
    const recordedIntent = (await import('../../fixtures/stripe/dispute_payment_intent_won.json')).default;
    const { stripeInstanceMetadata } = await import('@/lib/stripe/instance-marker');
    const product = await createProduct(), bump = await createBump(product.id);
    const cs = uniq('cs'), pi = uniq('pi'), email = `${uniq('withdrawn')}@example.com`;
    createdEmails.push(email);
    const buyer = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId: buyer });
    const metadata = { ...await stripeInstanceMetadata(), product_id: product.id, bump_product_ids: bump.id, user_id: buyer };
    const session = { ...recordedSession, id: cs, status: 'complete', payment_status: 'paid', mode: 'payment', currency: 'usd', amount_total: 1000, amount_subtotal: 1000, payment_intent: pi, customer_details: { email }, customer_email: email, metadata };
    const intent = { ...recordedIntent, id: pi, amount: 1000, currency: 'usd', status: 'succeeded', receipt_email: email, metadata };
    h.stripe = makeStripeShim({ session, paymentIntent: intent, sessionsByPI: [session] });
    expect((await db!.from('products').update({ is_active: false }).in('id', [product.id, bump.id])).error).toBeNull();
    const result = path === 'session' ? await verifyPaymentSession(cs, asUser(buyer, email)) : await verifyPaymentIntent(pi, asUser(buyer, email));
    expect(result.error).toBeUndefined();
    expect(result.access_granted).toBe(true);
    expect(await hasAccess(buyer, product.id)).toBe(true);
    expect(await hasAccess(buyer, bump.id)).toBe(true);
    expect(purchaseCalls()).toHaveLength(1);
  });
});

describe.skipIf(!hasSupabase)('subscription receipt verification @J730', () => {
  it.each(['open', 'unpaid'])('does not complete a subscription while it is %s', async state => {
    const recorded = (await import('../../fixtures/stripe/trial-first-mail-checkout.json')).default;
    h.stripe = makeStripeShim({ session: { ...recorded, id: uniq('cs'), status: state === 'open' ? 'open' : 'complete', payment_status: state === 'unpaid' ? 'unpaid' : 'paid' } });
    const result = await verifyPaymentSession('cs_not_paid');
    expect(result.access_granted).toBeUndefined();
    expect(result.scenario).toBeUndefined();
    expect(purchaseCalls()).toHaveLength(0);
  });
  it.each(['refunded', 'disputed', 'completed', 'partially_refunded'])('uses the saved invoice %s state for both visitors @J730', async status => {
    const recorded = (await import('../../fixtures/stripe/trial-first-mail-checkout.json')).default;
    const product = await createProduct({ product_type: 'subscription', price: 0, recurring_price: 10, billing_interval: 'month', billing_interval_count: 1 });
    const cs = uniq('cs'), invoice = uniq('in'), email = `${uniq('sub-receipt')}@example.com`;
    createdEmails.push(email);
    const buyer = await createAuthUser(email);
    const id = await seedPendingTx({ sessionId: invoice, productId: product.id, email, userId: buyer, status: 'completed' });
    expect((await db!.from('payment_transactions').update({ status, stripe_invoice_id: invoice, refunded_amount: status === 'refunded' ? 1000 : status === 'partially_refunded' ? 100 : 0 }).eq('id', id)).error).toBeNull();
    const terminal = status === 'refunded' || status === 'disputed';
    if (!terminal) expect((await db!.from('user_product_access').insert({ user_id: buyer, product_id: product.id, access_expires_at: new Date(Date.now() + 86400000).toISOString() })).error).toBeNull();
    for (const expanded of [false, true]) {
      h.stripe = makeStripeShim({ session: { ...recorded, id: cs, invoice: expanded ? { id: invoice } : invoice, metadata: { product_id: product.id }, customer_details: { email } } });
      for (const user of [null, asUser(buyer, email)]) {
        const result = await verifyPaymentSession(cs, user);
        expect(result).toMatchObject({ session_id: cs, payment_status: terminal ? status : 'paid', access_granted: !terminal });
        expect(mapVerifiedPaymentToStatus(result).paymentStatus).toBe(terminal ? status : user ? 'completed' : 'magic_link_sent');
      }
      const foreign = await verifyPaymentSession(cs, asUser('another', 'other@example.com'));
      expect(foreign.error).toBe('Session does not belong to current user');
      expect(foreign.customer_email).toBeUndefined();
    }
    expect(purchaseCalls()).toHaveLength(0);
  });
  it('waits for subscription fulfillment instead of promising unrecorded access', async () => {
    const recorded = (await import('../../fixtures/stripe/trial-first-mail-checkout.json')).default;
    h.stripe = makeStripeShim({ session: { ...recorded, id: uniq('cs'), customer_details: { email: 'waiting@example.com' }, metadata: {} } });
    const result = await verifyPaymentSession('cs_waiting', asUser('waiting', 'waiting@example.com'));
    expect(result.access_granted).toBe(false);
    expect(mapVerifiedPaymentToStatus(result).paymentStatus).toBe('received');
  });
});
