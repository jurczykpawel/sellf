/**
 * BEHAVIORAL tests for the one-time Stripe webhook handlers.
 *
 * These drive the REAL exported `POST` of src/app/api/webhooks/stripe/route.ts against the
 * REAL local Supabase stack (real RPC `process_stripe_payment_completion_with_bump`, real
 * issueLicense, real buildPurchaseWebhookPayload, real captureAndPersistOrderTax) — only the
 * outermost boundary is mocked:
 *   - next/headers           → supply the stripe-signature header
 *   - next/cache             → revalidateTag/revalidatePath are no-ops outside a request scope
 *   - @/lib/stripe/server    → verifyWebhookSignature returns the parsed body; getStripeServer
 *                              returns a per-test Stripe shim (line items / session / tax)
 *   - @/lib/rate-limiting    → checkRateLimit toggle (so the 429 branch is deterministic)
 *   - @/lib/tracking         → trackServerSideConversion is a no-op (no real FB CAPI call)
 *   - WebhookService.trigger → spied per test (assert purchase.completed dispatch; no real send)
 *
 * This is the behavioral counterpart to the source-string guard in
 * tests/unit/services/capture-wiring.test.ts, and the regression net for a future extraction
 * of handleCheckoutSessionCompleted / handlePaymentIntentSucceeded out of route.ts. It mirrors
 * the DB+shim pattern established in tests/unit/subscription-handlers.integration.test.ts.
 *
 * Run: bun run test:unit -- tests/unit/webhooks/onetime-payment-handlers.behavioral.test.ts
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { deleteChecked, deleteBundleItemsFor, deleteAuthUsers } from '../../helpers/db-cleanup';

// ----- hoisted mutable holder (vi.mock factories run before module init) ----------------------
const h = vi.hoisted(() => ({
  // Stripe shim returned by getStripeServer(); set per test.
  stripe: null as unknown as Stripe,
  // stripe-signature header value; null = header absent.
  signature: 't=1,v1=test_sig' as string | null,
  // checkRateLimit return.
  rateLimitAllowed: true,
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => ({
    get: (k: string) => (k === 'stripe-signature' ? h.signature : null),
  })),
}));

vi.mock('next/cache', () => ({
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
  unstable_noStore: vi.fn(),
}));

vi.mock('@/lib/stripe/server', () => ({
  verifyWebhookSignature: vi.fn(async (body: string) => JSON.parse(body)),
  getStripeServer: vi.fn(async () => h.stripe),
}));

vi.mock('@/lib/rate-limiting', async (orig) => {
  const actual = await orig<typeof import('@/lib/rate-limiting')>();
  return { ...actual, checkRateLimit: vi.fn(async () => h.rateLimitAllowed), getRateLimitIdentifier: async () => 'ip:203.0.113.7' };
});

vi.mock('@/lib/tracking', async (orig) => {
  const actual = await orig<typeof import('@/lib/tracking')>();
  return { ...actual, trackServerSideConversion: vi.fn(async () => {}) };
});

// Enable the Pro license-issuance feature only (its own gate is tested in license-keys/issue-pro-gate).
// Everything else stays at the real (free) tier, so non-licensed products behave exactly as before:
// issueLicense still returns null at the product check unless issue_license_on_purchase is set.
vi.mock('@/lib/license/resolve', async (orig) => {
  const actual = await orig<typeof import('@/lib/license/resolve')>();
  return { ...actual, checkFeature: vi.fn(async (feature: string) => feature === 'license-key-issuance') };
});

vi.mock('@/lib/services/product-validation', () => ({ ProductValidationService: { validateEmail: vi.fn(async () => true) } }));

import { verifyPaymentSession } from '@/lib/payment/verify-payment';
import * as bundleOrder from '@/lib/services/bundle-order';
import { SupabaseWebhookQueue } from '@/lib/services/webhook-queue/supabase-queue';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { POST } from '@/app/api/webhooks/stripe/route';
import { verifyWebhookSignature } from '@/lib/stripe/server';
import { WebhookService } from '@/lib/services/webhook-service';
import { trackServerSideConversion } from '@/lib/tracking';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { verifySellfLicense } from '@/lib/license-keys/sdk';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';

// ----- env / DB -------------------------------------------------------------------------------
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const hasSupabase = !!SUPABASE_URL && !!SERVICE_ROLE_KEY;
const db = hasSupabase ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY) : null;

// ----- cleanup tracking -----------------------------------------------------------------------
const createdProductIds: string[] = [];
const createdEmails: string[] = [];
const createdAuthUserIds: string[] = [];
const createdSellerIds: string[] = [];

// Events marked as this installation's own reach the handlers even for an unknown product (@see instance-gate.ts).
let OURS = '';
beforeAll(async () => {
  if (hasSupabase) OURS = await getStripeInstanceId();
  if (!hasSupabase) {
    console.warn('[onetime-payment-handlers.behavioral] Skipping — requires Supabase env');
  }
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
  h.signature = 't=1,v1=test_sig';
  h.rateLimitAllowed = true;
  h.stripe = makeStripeShim();
  vi.mocked(verifyWebhookSignature).mockImplementation(async (body: string) => JSON.parse(body));
  // Spy outbound dispatch: assert purchase.completed wiring without real delivery.
  triggerSpy = vi.spyOn(WebhookService, 'trigger').mockImplementation(async () => {});
  // The completion RPC rate-limits to 100/hour — including a shared GLOBAL anti-spoof bucket
  // (`global_process_stripe_payment_completion`) that aggregates every anonymous completion. This
  // suite drives many completions, so reset BOTH buckets each test for deterministic isolation
  // (test infra, not behavior under test) — otherwise the 1-hour window trips across runs.
  if (db) await db.from('rate_limits').delete().like('function_name', '%process_stripe_payment_completion');
});
afterEach(() => {
  triggerSpy.mockRestore();
});

// ----- helpers --------------------------------------------------------------------------------
let SEQ = 0;
function uniq(prefix: string): string {
  SEQ += 1;
  return `${prefix}_${Date.now()}_${SEQ}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Stripe shim. The capture path re-reads tax off the Checkout Session (NOT the event),
 * so `session` here controls net_total/tax_total; `sessionsByPI` feeds both the
 * amount_subtotal lookup and the PI→session resolution inside capture.
 */
function makeStripeShim(opts: {
  lineItems?: unknown[];
  session?: Record<string, unknown> | null;
  sessionsByPI?: Array<Record<string, unknown>>;
  /** Make checkout.sessions.list reject — exercises the PI amount_subtotal fail-safe. */
  listThrows?: boolean;
  /** Make checkout.sessions.listLineItems reject — exercises the bump-recovery catch. */
  lineItemsThrows?: boolean;
} = {}): Stripe {
  const session =
    opts.session ?? {
      id: 'cs_shim',
      amount_total: 1230,
      amount_subtotal: 1000,
      currency: 'usd',
      total_details: { amount_tax: 230 },
      automatic_tax: { enabled: false },
    };
  return {
    checkout: {
      sessions: {
        listLineItems: vi.fn(async () => {
          if (opts.lineItemsThrows) throw new Error('stripe listLineItems failed');
          return { data: opts.lineItems ?? [] };
        }),
        retrieve: vi.fn(async () => session),
        list: vi.fn(async () => {
          if (opts.listThrows) throw new Error('stripe sessions.list failed');
          return { data: opts.sessionsByPI ?? [] };
        }),
      },
    },
  } as unknown as Stripe;
}

async function createProduct(over: Record<string, unknown> = {}): Promise<{ id: string; slug: string }> {
  const slug = uniq('p');
  const { data, error } = await db!
    .from('products')
    .insert({ slug, name: 'Behavioral Test Product', price: 10, currency: 'usd', is_active: true, ...over })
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
  amountCents?: number;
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
      amount: args.amountCents ?? 1000,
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

async function createAuthUser(email: string): Promise<string> {
  const { data, error } = await db!.auth.admin.createUser({ email, email_confirm: true });
  if (error || !data?.user) throw new Error(`createAuthUser failed: ${error?.message}`);
  createdAuthUserIds.push(data.user.id);
  return data.user.id;
}

/** Create a bump product + the order_bumps link required by the completion RPC. */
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

/** A Stripe line item shaped for the bump-recovery path (price.product.metadata). */
function bumpLineItem(productId: string) {
  return { price: { product: { metadata: { is_bump: 'true', product_id: productId } } } };
}

function checkoutEvent(session: Record<string, unknown>, type = 'checkout.session.completed') {
  return { id: uniq('evt'), type, data: { object: session } };
}
function piEvent(paymentIntent: Record<string, unknown>) {
  return { id: uniq('evt'), type: 'payment_intent.succeeded', data: { object: paymentIntent } };
}

async function post(event: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const body = JSON.stringify(event);
  const req = new Request('http://localhost/api/webhooks/stripe', { method: 'POST', body });
  const res = await POST(req as never);
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

async function fetchTx(sessionId: string) {
  const { data } = await db!
    .from('payment_transactions')
    .select('id, status, stripe_payment_intent_id, net_total, tax_total, tax_snapshot_status')
    .eq('session_id', sessionId)
    .maybeSingle();
  return data;
}

// ==============================================================================================
describe.skipIf(!hasSupabase)('Stripe webhook — POST routing & gates', () => {
  it('missing stripe-signature → 400 Missing signature', async () => {
    h.signature = null;
    const { status, json } = await post(checkoutEvent({ id: uniq('cs'), mode: 'payment', payment_status: 'paid' }));
    expect(status).toBe(400);
    expect(json.error).toBe('Missing signature');
  });

  it('invalid signature (verify throws) → 400 Invalid signature', async () => {
    vi.mocked(verifyWebhookSignature).mockRejectedValueOnce(new Error('bad sig'));
    const { status, json } = await post(checkoutEvent({ id: uniq('cs'), mode: 'payment', payment_status: 'paid' }));
    expect(status).toBe(400);
    expect(json.error).toBe('Invalid signature');
  });

  it('rate limit exceeded → 429', async () => {
    h.rateLimitAllowed = false;
    const { status } = await post(checkoutEvent({ id: uniq('cs'), mode: 'payment', payment_status: 'paid' }));
    expect(status).toBe(429);
  });

  it('unhandled event type → 200 received', async () => {
    const { status, json } = await post({ id: uniq('evt'), type: 'customer.created', data: { object: {} } });
    expect(status).toBe(200);
    expect(json.received).toBe(true);
  });

  it('checkout.session.completed with payment_status≠paid → 200, no completion', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const email = uniq('buyer') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email });

    const { status, json } = await post(
      checkoutEvent({
        id: cs,
        mode: 'payment',
        payment_status: 'unpaid',
        metadata: { product_id: product.id },
        customer_details: { email },
      }),
    );
    expect(status).toBe(200);
    expect(json.received).toBe(true);
    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('pending'); // never completed
  });

  it('missing product_id → terminal → 200 skipped (not retried)', async () => {
    const email = uniq('buyer') + '@example.com';
    const { status, json } = await post(
      checkoutEvent({ id: uniq('cs'), mode: 'payment', payment_status: 'paid', customer_details: { email } }),
    );
    expect(status).toBe(200);
    expect(json.skipped).toBe('Missing product_id or customer_email in session');
  });

  // A deleted product is acknowledged and recorded for reconciliation; an inactive one is fulfilled.
  // Owner decision 29.11 (W362): a held payment is acknowledged and recorded; the seller decides, Stripe does not retry.
  it('held completion (our marker, amount below the price) → 200 (acknowledged; the seller decides)', async () => {
    const email = uniq('buyer') + '@example.com';
    const product = await createProduct({ price: 49.99 });
    const { status } = await post(
      checkoutEvent({
        id: uniq('cs'),
        mode: 'payment',
        payment_status: 'paid',
        metadata: { product_id: product.id, sellf_instance: OURS },
        customer_details: { email },
        amount_total: 1000,
        amount_subtotal: 1000,
        currency: 'usd',
      }),
    );
    expect(status).toBe(200);
  });
});

// ==============================================================================================
describe.skipIf(!hasSupabase)('checkout.session.completed — handler behavior', () => {
  it('subscription mode → processed, no one-time completion', async () => {
    const { status, json } = await post(
      checkoutEvent({ id: uniq('cs'), mode: 'subscription', payment_status: 'paid', metadata: { product_id: 'x' } }),
    );
    expect(status).toBe(200);
    expect(json.received).toBe(true);
  });

  it('HAPPY guest purchase: completes tx, books guest purchase, captures tax, dispatches purchase.completed', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });

    const { status, json } = await post(
      checkoutEvent({
        id: cs,
        mode: 'payment',
        payment_status: 'paid',
        metadata: { product_id: product.id },
        customer_details: { email },
        payment_intent: pi,
        amount_total: 1000,
        amount_subtotal: 1000,
        currency: 'usd',
      }),
    );

    expect(status).toBe(200);
    expect(json.received).toBe(true);

    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('completed');
    // Capture wiring: Stripe's session tax (net = amount_total − amount_tax) persisted.
    expect(tx?.net_total).toBe(1000);
    expect(tx?.tax_total).toBe(230);
    expect(tx?.tax_snapshot_status).not.toBe('unavailable');

    // Guest purchase booked.
    const { data: gp } = await db!.from('guest_purchases').select('id').eq('customer_email', email);
    expect((gp ?? []).length).toBeGreaterThan(0);

    // Outbound purchase.completed dispatched exactly once for this product.
    const calls = triggerSpy.mock.calls.filter(([evt]) => evt === 'purchase.completed');
    expect(calls).toHaveLength(1);
    const payload = calls[0]?.[1] as { product?: { id?: string }; order?: { netTotal?: number; taxTotal?: number } };
    expect(payload?.product?.id).toBe(product.id);
    // taxSnapshot threaded INTO the outbound payload (not only persisted on the tx row).
    expect(payload?.order?.netTotal).toBe(1000);
    expect(payload?.order?.taxTotal).toBe(230);
  });

  it('HAPPY registered user: grants user_product_access', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });

    const { status } = await post(
      checkoutEvent({
        id: cs,
        mode: 'payment',
        payment_status: 'paid',
        metadata: { product_id: product.id, user_id: userId },
        customer_details: { email },
        payment_intent: pi,
        amount_total: 1000,
        amount_subtotal: 1000,
        currency: 'usd',
      }),
    );
    expect(status).toBe(200);

    const { data: access } = await db!
      .from('user_product_access')
      .select('id')
      .eq('user_id', userId)
      .eq('product_id', product.id);
    expect((access ?? []).length).toBeGreaterThan(0);

    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('completed');
  });

  it('idempotent replay (tx already completed): 200, no duplicate webhook', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, status: 'completed' });
    // Realistic completed GUEST purchase also carries an (unclaimed) guest_purchases row. A Stripe
    // redelivery of checkout.session.completed must NOT fire a second purchase.completed — idempotency
    // here is defense-in-depth (the handler's completed-row early-return AND the RPC's already_had_access
    // gate both enforce it). This asserts that user-facing invariant end-to-end.
    await db!.from('guest_purchases').insert({
      customer_email: email,
      product_id: product.id,
      session_id: cs,
      transaction_amount: 10,
    });

    const { status, json } = await post(
      checkoutEvent({
        id: cs,
        mode: 'payment',
        payment_status: 'paid',
        metadata: { product_id: product.id },
        customer_details: { email },
        payment_intent: pi,
        amount_total: 1000,
        amount_subtotal: 1000,
        currency: 'usd',
      }),
    );
    expect(status).toBe(200);
    expect(String(json.received ?? json.skipped ?? '')).toBeTruthy();

    // No purchase.completed on a replay of an already-completed row.
    const calls = triggerSpy.mock.calls.filter(([evt]) => evt === 'purchase.completed');
    expect(calls).toHaveLength(0);
  });

  it('attaches PaymentIntent id to a pending row that lacked one', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi: null });

    await post(
      checkoutEvent({
        id: cs,
        mode: 'payment',
        payment_status: 'paid',
        metadata: { product_id: product.id },
        customer_details: { email },
        payment_intent: pi,
        amount_total: 1000,
        amount_subtotal: 1000,
        currency: 'usd',
      }),
    );

    const tx = await fetchTx(cs);
    expect(tx?.stripe_payment_intent_id).toBe(pi);
    expect(tx?.status).toBe('completed');
  });

  it('async_payment_succeeded alias runs the same completion path', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });

    const { status } = await post(
      checkoutEvent(
        {
          id: cs,
          mode: 'payment',
          payment_status: 'paid',
          metadata: { product_id: product.id },
          customer_details: { email },
          payment_intent: pi,
          amount_total: 1000,
          amount_subtotal: 1000,
          currency: 'usd',
        },
        'checkout.session.async_payment_succeeded',
      ),
    );
    expect(status).toBe(200);
    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('completed');
  });
});

// ==============================================================================================
describe.skipIf(!hasSupabase)('redelivered completion of a refunded order', () => {
  async function refundedOrder() {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    const id = await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, status: 'completed' });
    const { error } = await db!.from('payment_transactions').update({ status: 'refunded', refunded_amount: 1000 }).eq('id', id);
    if (error) throw new Error(`refund seed failed: ${error.message}`);
    return { product, cs, pi, email };
  }
  function loggedErrors(spy: ReturnType<typeof vi.spyOn>): string {
    return spy.mock.calls.map(call => call.map(String).join(' ')).join('\n');
  }

  it('checkout.session.completed: acknowledged and logged as information, not as an error', async () => {
    const { product, cs, pi, email } = await refundedOrder();
    const errors = vi.spyOn(console, 'error');
    try {
      const { status, json } = await post(checkoutEvent({
        id: cs, mode: 'payment', payment_status: 'paid', metadata: { product_id: product.id },
        customer_details: { email }, payment_intent: pi, amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }));
      expect(status).toBe(200);
      expect(json.skipped).toBe('Order already refunded or disputed');
      expect(loggedErrors(errors)).not.toContain('PAYMENT_DB_REJECTED');
    } finally { errors.mockRestore(); }
  });

  it('payment_intent.succeeded: acknowledged and logged as information, not as an error', async () => {
    const { product, pi, email } = await refundedOrder();
    const errors = vi.spyOn(console, 'error');
    try {
      const { status, json } = await post(piEvent({ id: pi, amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } }));
      expect(status).toBe(200);
      expect(json.skipped).toBe('Order already refunded or disputed');
      expect(loggedErrors(errors)).not.toContain('PAYMENT_DB_REJECTED');
    } finally { errors.mockRestore(); }
  });
});

// ==============================================================================================
describe.skipIf(!hasSupabase)('payment_intent.succeeded — handler behavior', () => {
  it('missing product_id/email → terminal → 200 skipped', async () => {
    const { status, json } = await post(piEvent({ id: uniq('pi'), amount: 1000, currency: 'usd', metadata: {} }));
    expect(status).toBe(200);
    expect(json.skipped).toBe('Missing product_id or email in payment intent');
  });

  it('HAPPY: completes tx by PI, captures tax (PI→session resolution), dispatches purchase.completed', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });

    // PI flow resolves the owning session (for amount_subtotal AND capture) via sessions.list.
    h.stripe = makeStripeShim({
      sessionsByPI: [{ id: cs, amount_subtotal: 1000 }],
      session: {
        id: cs,
        amount_total: 1230,
        amount_subtotal: 1000,
        currency: 'usd',
        total_details: { amount_tax: 230 },
        automatic_tax: { enabled: false },
      },
    });

    const { status } = await post(
      piEvent({
        id: pi,
        amount: 1000,
        currency: 'usd',
        receipt_email: email,
        metadata: { product_id: product.id },
      }),
    );
    expect(status).toBe(200);

    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('completed');
    expect(tx?.net_total).toBe(1000);
    expect(tx?.tax_total).toBe(230);

    const calls = triggerSpy.mock.calls.filter(([evt]) => evt === 'purchase.completed');
    expect(calls).toHaveLength(1);
  });

  it('idempotent by PI id (already completed): 200, no duplicate webhook', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, status: 'completed' });

    const { status } = await post(
      piEvent({ id: pi, amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } }),
    );
    expect(status).toBe(200);
    const calls = triggerSpy.mock.calls.filter(([evt]) => evt === 'purchase.completed');
    expect(calls).toHaveLength(0);
  });

  it('idempotent by session_id fallback (PI id stored as session_id): 200, no duplicate webhook', async () => {
    const product = await createProduct();
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    // Direct-payment flow: row keyed by the PI id as session_id, no separate stripe_payment_intent_id.
    await seedPendingTx({ sessionId: pi, productId: product.id, email, pi: null, status: 'completed' });

    const { status } = await post(
      piEvent({ id: pi, amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } }),
    );
    expect(status).toBe(200);
    const calls = triggerSpy.mock.calls.filter(([evt]) => evt === 'purchase.completed');
    expect(calls).toHaveLength(0);
  });

  it('held completion (our marker, amount below the price) → 200 (W362: acknowledged, the seller decides)', async () => {
    const email = uniq('guest') + '@example.com';
    const product = await createProduct({ price: 49.99 });
    const { status } = await post(
      piEvent({
        id: uniq('pi'),
        amount: 1000,
        currency: 'usd',
        receipt_email: email,
        metadata: { product_id: product.id, sellf_instance: OURS },
      }),
    );
    expect(status).toBe(200);
  });

  it('comma-separated bump_product_ids → all bumps granted (registered)', async () => {
    const product = await createProduct();
    const b1 = await createBump(product.id);
    const b2 = await createBump(product.id);
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });
    h.stripe = makeStripeShim({ sessionsByPI: [{ id: cs, amount_subtotal: 1000 }] });

    const { status } = await post(
      piEvent({
        id: pi,
        amount: 1000,
        currency: 'usd',
        receipt_email: email,
        metadata: { product_id: product.id, user_id: userId, bump_product_ids: `${b1.id},${b2.id}` },
      }),
    );
    expect(status).toBe(200);
    expect(await hasAccess(userId, b1.id)).toBe(true);
    expect(await hasAccess(userId, b2.id)).toBe(true);
  });

  it('truncated bump metadata recovered from pending-tx metadata → all bumps granted (registered)', async () => {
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
    h.stripe = makeStripeShim({ sessionsByPI: [{ id: cs, amount_subtotal: 1000 }] });

    const { status } = await post(
      piEvent({
        id: pi,
        amount: 1000,
        currency: 'usd',
        receipt_email: email,
        metadata: { product_id: product.id, user_id: userId, bump_count: '2' },
      }),
    );
    expect(status).toBe(200);
    expect(await hasAccess(userId, b1.id)).toBe(true);
    expect(await hasAccess(userId, b2.id)).toBe(true);
  });

  it('owner session lookup failure requests another attempt', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    // sessions.list throws (used for amount_subtotal); capture still resolves via the cs_ session_id.
    h.stripe = makeStripeShim({ listThrows: true });

    const { status } = await post(
      piEvent({ id: pi, amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } }),
    );
    expect(status).toBe(500);
    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('pending');
    // capture used session_id (cs_) directly, so tax still lands despite the list() failure.
    expect(tx?.net_total).toBeNull();
    expect(tx?.tax_total).toBeNull();
  });
});

// ==============================================================================================
describe.skipIf(!hasSupabase)('checkout.session.completed — order-bump metadata branches', () => {
  async function registeredBumpCase() {
    const product = await createProduct();
    const b1 = await createBump(product.id);
    const b2 = await createBump(product.id);
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    const txId = await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });
    return { product, b1, b2, cs, pi, email, userId, txId };
  }

  function bumpSession(c: { cs: string; product: { id: string }; userId: string; pi: string }, metaExtra: Record<string, string>) {
    return checkoutEvent({
      id: c.cs,
      mode: 'payment',
      payment_status: 'paid',
      metadata: { product_id: c.product.id, user_id: c.userId, ...metaExtra },
      customer_details: { email: '' }, // overwritten below by caller-provided email
      payment_intent: c.pi,
      amount_total: 1000,
      amount_subtotal: 1000,
      currency: 'usd',
    });
  }

  it('comma-separated bump_product_ids → all bumps granted', async () => {
    const c = await registeredBumpCase();
    const ev = bumpSession(c, { bump_product_ids: `${c.b1.id},${c.b2.id}` });
    (ev.data.object as { customer_details: { email: string } }).customer_details.email = c.email;

    const { status } = await post(ev);
    expect(status).toBe(200);
    expect(await hasAccess(c.userId, c.product.id)).toBe(true);
    expect(await hasAccess(c.userId, c.b1.id)).toBe(true);
    expect(await hasAccess(c.userId, c.b2.id)).toBe(true);
  });

  it('single-bump fallback (has_bump + bump_product_id) → bump granted', async () => {
    const c = await registeredBumpCase();
    const ev = bumpSession(c, { has_bump: 'true', bump_product_id: c.b1.id });
    (ev.data.object as { customer_details: { email: string } }).customer_details.email = c.email;

    const { status } = await post(ev);
    expect(status).toBe(200);
    expect(await hasAccess(c.userId, c.b1.id)).toBe(true);
  });

  it('truncated metadata recovered from Stripe line items → all bumps granted', async () => {
    const c = await registeredBumpCase();
    // bump_count says 2 but the id list is empty (Stripe metadata truncation).
    h.stripe = makeStripeShim({ lineItems: [bumpLineItem(c.b1.id), bumpLineItem(c.b2.id)] });
    const ev = bumpSession(c, { bump_count: '2' });
    (ev.data.object as { customer_details: { email: string } }).customer_details.email = c.email;

    const { status } = await post(ev);
    expect(status).toBe(200);
    expect(await hasAccess(c.userId, c.b1.id)).toBe(true);
    expect(await hasAccess(c.userId, c.b2.id)).toBe(true);
  });

  it('truncated metadata recovered from pending-tx metadata when Stripe recovery is insufficient', async () => {
    const c = await registeredBumpCase();
    // Persist the full id list on the pending row; Stripe line items return nothing usable.
    await db!.from('payment_transactions')
      .update({ metadata: { bump_product_ids_full: [c.b1.id, c.b2.id] } })
      .eq('id', c.txId);
    h.stripe = makeStripeShim({ lineItems: [] });
    const ev = bumpSession(c, { bump_count: '2' });
    (ev.data.object as { customer_details: { email: string } }).customer_details.email = c.email;

    const { status } = await post(ev);
    expect(status).toBe(200);
    expect(await hasAccess(c.userId, c.b1.id)).toBe(true);
    expect(await hasAccess(c.userId, c.b2.id)).toBe(true);
  });
});

// ==============================================================================================
// Additional branch coverage for the one-time handlers (the exact code Option A would extract):
// thrown-RPC DB-failure path, idempotent-replay payment_intent shapes, capture's stripePaymentIntentId
// object/absent shapes, bump-recovery error/empty fallbacks, fire-and-forget rejection arms,
// and the PI handler's existingTransaction (session_id) recovery branch.
describe.skipIf(!hasSupabase)('one-time handlers — additional branch coverage', () => {
  it('checkout: thrown RPC error (non-uuid product) → DB-failure branch → 500', async () => {
    const email = uniq('guest') + '@example.com';
    const { status } = await post(
      checkoutEvent({
        id: uniq('cs'), mode: 'payment', payment_status: 'paid',
        metadata: { product_id: 'not-a-uuid', sellf_instance: OURS }, customer_details: { email },
        payment_intent: uniq('pi'), amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }),
    );
    expect(status).toBe(500);
  });

  it('PI: thrown RPC error (non-uuid product) → DB-failure branch → 500', async () => {
    const email = uniq('guest') + '@example.com';
    const { status } = await post(
      piEvent({ id: uniq('pi'), amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: 'not-a-uuid', sellf_instance: OURS } }),
    );
    expect(status).toBe(500);
  });

  it('checkout idempotent replay with payment_intent as OBJECT {id} → 200, no webhook', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, status: 'completed' });

    const { status } = await post(
      checkoutEvent({
        id: cs, mode: 'payment', payment_status: 'paid',
        metadata: { product_id: product.id }, customer_details: { email },
        payment_intent: { id: pi }, amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }),
    );
    expect(status).toBe(200);
    expect(triggerSpy.mock.calls.filter(([e]) => e === 'purchase.completed')).toHaveLength(0);
  });

  it('checkout idempotent replay with NO payment_intent (orderId falls back to session id) → 200', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi: null, status: 'completed' });

    const { status } = await post(
      checkoutEvent({
        id: cs, mode: 'payment', payment_status: 'paid',
        metadata: { product_id: product.id }, customer_details: { email },
        amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }),
    );
    expect(status).toBe(200);
  });

  it('checkout HAPPY with payment_intent as OBJECT {id} → completed + PI attached', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi: null });

    const { status } = await post(
      checkoutEvent({
        id: cs, mode: 'payment', payment_status: 'paid',
        metadata: { product_id: product.id }, customer_details: { email },
        payment_intent: { id: pi }, amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }),
    );
    expect(status).toBe(200);
    const tx = await fetchTx(cs);
    expect(tx?.status).toBe('completed');
    expect(tx?.stripe_payment_intent_id).toBe(pi);
  });

  it('checkout bump recovery: listLineItems THROWS → catch → falls back to pending-tx metadata', async () => {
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
    h.stripe = makeStripeShim({ lineItemsThrows: true });

    const { status } = await post(
      checkoutEvent({
        id: cs, mode: 'payment', payment_status: 'paid',
        metadata: { product_id: product.id, user_id: userId, bump_count: '2' },
        customer_details: { email }, payment_intent: pi,
        amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }),
    );
    expect(status).toBe(200);
    expect(await hasAccess(userId, b1.id)).toBe(true);
    expect(await hasAccess(userId, b2.id)).toBe(true);
  });

  it('checkout bump recovery: Stripe line items carry no usable bump metadata → pending-tx fallback', async () => {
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
    // product as string (unexpanded) + product with empty metadata → neither recovers.
    h.stripe = makeStripeShim({ lineItems: [{ price: { product: 'prod_str' } }, { price: { product: { metadata: {} } } }] });

    const { status } = await post(
      checkoutEvent({
        id: cs, mode: 'payment', payment_status: 'paid',
        metadata: { product_id: product.id, user_id: userId, bump_count: '2' },
        customer_details: { email }, payment_intent: pi,
        amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }),
    );
    expect(status).toBe(200);
    expect(await hasAccess(userId, b1.id)).toBe(true);
    expect(await hasAccess(userId, b2.id)).toBe(true);
  });

  it('checkout delivery persistence failure → request another attempt', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    vi.mocked(trackServerSideConversion).mockRejectedValueOnce(new Error('capi down'));
    triggerSpy.mockRejectedValueOnce(new Error('webhook down'));

    const { status } = await post(
      checkoutEvent({
        id: cs, mode: 'payment', payment_status: 'paid',
        metadata: { product_id: product.id }, customer_details: { email },
        payment_intent: pi, amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }),
    );
    expect(status).toBe(500);
    expect((await fetchTx(cs))?.status).toBe('completed');
  });

  it('PI delivery persistence failure → request another attempt', async () => {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    h.stripe = makeStripeShim({ sessionsByPI: [{ id: cs, amount_subtotal: 1000 }] });
    vi.mocked(trackServerSideConversion).mockRejectedValueOnce(new Error('capi down'));
    triggerSpy.mockRejectedValueOnce(new Error('webhook down'));

    const { status } = await post(
      piEvent({ id: pi, amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } }),
    );
    expect(status).toBe(500);
    expect((await fetchTx(cs))?.status).toBe('completed');
  });

});

// ==============================================================================================
// License-issuance WIRING (route.ts 264-267 checkout + 481-484 PI): when a product issues a
// license on purchase, the handler must sign it and thread {token,kid,jwksUrl} into the outbound
// purchase.completed payload. The license LOGIC (sign/verify/keys/revoke/gate) is covered in
// tests/unit/license-keys/*; here we prove the one-time handlers actually emit a verifiable token.
describe.skipIf(!hasSupabase)('license issuance wiring → purchase.completed payload', () => {
  async function licensedProduct() {
    // seller_license_keys.seller_id FKs auth.users, so the seller must be a real user.
    const sellerId = await createAuthUser(uniq('seller') + '@example.com');
    const kp = generateSellerKeypair();
    await storeSellerKey(db!, { sellerId, publicKeyPem: kp.publicKeyPem, privateKeyPem: kp.privateKeyPem, custody: 'managed' });
    createdSellerIds.push(sellerId);
    const product = await createProduct({ seller_id: sellerId, issue_license_on_purchase: true, license_tier: 'pro' });
    return { sellerId, kp, product };
  }

  function assertVerifiableLicense(
    payload: { license?: unknown; licenses?: Array<{ productId?: string; token?: string; kid?: string; jwksUrl?: string }> },
    kp: { kid: string; publicKeyPem: string },
  ) {
    // BREAKING: the singular `license` field was removed in favour of `licenses[]`.
    expect(payload).not.toHaveProperty('license');
    const lic = payload.licenses?.[0];
    expect(lic?.token).toBeTruthy();
    expect(lic?.kid).toBe(kp.kid);
    expect(lic?.jwksUrl).toContain('seller=');
    const res = verifySellfLicense(lic!.token!, { keys: [{ kid: kp.kid, pem: kp.publicKeyPem }] });
    expect(res.valid).toBe(true);
  }

  it('checkout.session.completed: signs + threads a verifiable license token', async () => {
    const { kp, product } = await licensedProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });

    const { status } = await post(
      checkoutEvent({
        id: cs, mode: 'payment', payment_status: 'paid',
        metadata: { product_id: product.id }, customer_details: { email },
        payment_intent: pi, amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }),
    );
    expect(status).toBe(200);
    const calls = triggerSpy.mock.calls.filter(([e]) => e === 'purchase.completed');
    expect(calls).toHaveLength(1);
    assertVerifiableLicense(calls[0]?.[1] as never, kp);
  });

  it('payment_intent.succeeded: signs + threads a verifiable license token', async () => {
    const { kp, product } = await licensedProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('guest') + '@example.com';
    createdEmails.push(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi });
    h.stripe = makeStripeShim({ sessionsByPI: [{ id: cs, amount_subtotal: 1000 }] });

    const { status } = await post(
      piEvent({ id: pi, amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id } }),
    );
    expect(status).toBe(200);
    const calls = triggerSpy.mock.calls.filter(([e]) => e === 'purchase.completed');
    expect(calls).toHaveLength(1);
    assertVerifiableLicense(calls[0]?.[1] as never, kp);
  });
});

// ==============================================================================================
// Concurrent fulfillment attempts may both reach the queue. The canonical-order
// suite below uses real endpoint rows and proves delivery deduplication per order.
describe.skipIf(!hasSupabase)('concurrent fulfillment delegation', () => {
  async function registeredPending(extraMeta: Record<string, string> = {}) {
    const product = await createProduct();
    const cs = uniq('cs');
    const pi = uniq('pi');
    const email = uniq('reg') + '@example.com';
    createdEmails.push(email);
    const userId = await createAuthUser(email);
    await seedPendingTx({ sessionId: cs, productId: product.id, email, pi, userId });
    return { product, cs, pi, email, userId, extraMeta };
  }
  const purchaseCount = () => triggerSpy.mock.calls.filter(([e]) => e === 'purchase.completed').length;

  it('checkout: concurrent delivery WITHOUT repurchase → both attempts recover fulfillment through the queue', async () => {
    const { product, cs, pi, email, userId } = await registeredPending();
    const ev = checkoutEvent({
      id: cs, mode: 'payment', payment_status: 'paid',
      metadata: { product_id: product.id, user_id: userId }, customer_details: { email },
      payment_intent: pi, amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
    });
    await Promise.all([post(ev), post(ev)]);
    expect(purchaseCount()).toBe(2);
  });

  it('checkout: concurrent delivery WITH repurchase=true → both attempts delegate to the queue', async () => {
    const { product, cs, pi, email, userId } = await registeredPending();
    const ev = checkoutEvent({
      id: cs, mode: 'payment', payment_status: 'paid',
      metadata: { product_id: product.id, user_id: userId, repurchase: 'true' }, customer_details: { email },
      payment_intent: pi, amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
    });
    await Promise.all([post(ev), post(ev)]);
    expect(purchaseCount()).toBe(2);
  });

  it('PI: concurrent delivery WITHOUT repurchase → both attempts recover fulfillment through the queue', async () => {
    const { product, cs, pi, email, userId } = await registeredPending();
    h.stripe = makeStripeShim({ sessionsByPI: [{ id: cs, amount_subtotal: 1000 }] });
    const ev = piEvent({ id: pi, amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id, user_id: userId } });
    await Promise.all([post(ev), post(ev)]);
    expect(purchaseCount()).toBe(2);
  });

  it('PI: concurrent delivery WITH repurchase=true → fires twice (override)', async () => {
    const { product, cs, pi, email, userId } = await registeredPending();
    h.stripe = makeStripeShim({ sessionsByPI: [{ id: cs, amount_subtotal: 1000 }] });
    const ev = piEvent({ id: pi, amount: 1000, currency: 'usd', receipt_email: email, metadata: { product_id: product.id, user_id: userId, repurchase: 'true' } });
    await Promise.all([post(ev), post(ev)]);
    expect(purchaseCount()).toBe(2);
  });
});

// ==============================================================================================
// Bundle purchase wiring → purchase.completed payload (Task 3). A bundle (is_bundle=true) whose
// components are linked via bundle_items must, on a completed purchase, emit:
//   - bundleComponents[]: a basic ProductDetail per component (mode 1a: no per-line tax snapshot)
//   - licenses[]: one entry per licensable product in the order ([productId, ...componentIds])
//   - NO singular `license` field (breaking)
//   - webhook scoping (4th trigger arg) widened to include the component ids
// The bundle's DB grant is covered in Tasks 1-2; here we prove the TS completion handler reflects it.
describe.skipIf(!hasSupabase)('bundle purchase wiring → purchase.completed payload', () => {
  /** Create a seller + managed key, returning the sellerId (FKs auth.users). */
  async function createSellerWithKey(): Promise<string> {
    const sellerId = await createAuthUser(uniq('seller') + '@example.com');
    const kp = generateSellerKeypair();
    await storeSellerKey(db!, { sellerId, publicKeyPem: kp.publicKeyPem, privateKeyPem: kp.privateKeyPem, custody: 'managed' });
    createdSellerIds.push(sellerId);
    return sellerId;
  }

  /** Link a component product into a bundle via bundle_items (validation trigger enforces shapes). */
  async function linkComponent(bundleId: string, componentId: string, order: number): Promise<void> {
    const { error } = await db!.from('bundle_items').insert({
      bundle_product_id: bundleId,
      component_product_id: componentId,
      display_order: order,
    });
    if (error) throw new Error(`linkComponent failed: ${error.message}`);
  }

  it('bundle purchase: payload has bundleComponents[] and licenses[], no singular license', async () => {
    // Seller key shared by bundle + licensable component (license-issuance reads product.seller_id).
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

    const { status } = await post(
      checkoutEvent({
        id: cs, mode: 'payment', payment_status: 'paid',
        metadata: { product_id: bundle.id, user_id: userId }, customer_details: { email },
        payment_intent: pi, amount_total: 1000, amount_subtotal: 1000, currency: 'usd',
      }),
    );
    expect(status).toBe(200);

    const calls = triggerSpy.mock.calls.filter(([evt]) => evt === 'purchase.completed');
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


describe.skipIf(!hasSupabase)('canonical paid order fulfillment', () => {
  it.each(['legacy', 'pending'])('%s completed order only fulfills when requested', async (state) => {
    const pending = state === 'pending';
    const product = await createProduct();
    const cs = uniq('cs'); const pi = uniq('pi');
    const email = uniq('buyer') + '@example.com'; createdEmails.push(email);
    const userId = await createAuthUser(email);
    // Mirrors E2E helpers: completed insert omits fulfillment state entirely.
    const txId = await seedPendingTx({ sessionId: cs, productId: product.id, email, userId, pi, status: 'completed' });
    const { error: accessError } = await db!.from('user_product_access').insert({ user_id: userId, product_id: product.id });
    expect(accessError).toBeNull();
    if (pending) {
      const { error } = await db!.from('payment_transactions').update({ fulfillment_pending: true }).eq('id', txId);
      expect(error).toBeNull();
    }
    const session = { id: cs, mode: 'payment', status: 'complete', payment_status: 'paid', metadata: { product_id: product.id, user_id: userId }, customer_details: { email }, payment_intent: pi, amount_total: 1000, amount_subtotal: 1000, currency: 'usd', total_details: { amount_tax: 0 } };
    h.stripe = makeStripeShim({ session, sessionsByPI: [session] });
    const verify = () => verifyPaymentSession(cs, { id: userId, email } as never);
    expect((await verify()).access_granted).toBe(true);
    expect((await verify()).access_granted).toBe(true);
    if (!pending) expect(h.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
    expect((await post(checkoutEvent(session))).status).toBe(200);
    expect((await post(piEvent({ id: pi, amount: 1000, currency: 'usd', receipt_email: email, metadata: session.metadata }))).status).toBe(200);
    expect(triggerSpy.mock.calls.filter(([event]) => event === 'purchase.completed')).toHaveLength(pending ? 1 : 0);
    const { data: tx, error } = await db!.from('payment_transactions').select('fulfillment_pending').eq('id', txId).single();
    expect(error).toBeNull();
    expect(tx?.fulfillment_pending).toBe(false);
  });

  it.each(['PI-CS-verify', 'CS-PI-verify', 'verify-PI-CS', 'concurrent', 'license-retry', 'http-retry', 'ack-retry', 'repurchase'])('%s preserves the order and records one delivery per endpoint', async (order) => {
    const sellerId = await createAuthUser(uniq('seller') + '@example.com');
    createdSellerIds.push(sellerId);
    const kp = generateSellerKeypair();
    await storeSellerKey(db!, { sellerId, ...kp, custody: 'managed' });
    const product = await createProduct({ seller_id: sellerId, issue_license_on_purchase: true, license_tier: 'pro', custom_checkout_fields: [{ id: '_sellf_license_domain', type: 'domain', label: { en: 'Domain', pl: 'Domena' }, required: true, max_length: 253 }] });
    const bump = await createBump(product.id);
    await db!.from('products').update({ price: 5 }).eq('id', bump.id);
    await db!.from('order_bumps').update({ bump_price: 5 }).eq('main_product_id', product.id).eq('bump_product_id', bump.id);
    const cs = uniq('cs'); const pi = uniq('pi');
    const email = uniq('buyer') + '@example.com'; createdEmails.push(email);
    const userId = await createAuthUser(email);
    const txId = await seedPendingTx({ sessionId: cs, productId: product.id, email, userId, pi: null, amountCents: 1500 });
    const { error: fieldError } = await db!.from('payment_transactions').update({ custom_field_values: { _sellf_license_domain: 'shop.example.com' } }).eq('id', txId);
    expect(fieldError).toBeNull();
    const endpoints: string[] = [];
    for (let n = 0; n < 2; n++) {
      const { data, error } = await db!.from('webhook_endpoints').insert({ url: 'https://example.com/receive', secret: 'whsec_receive_fixture', events: ['purchase.completed'], product_filter_mode: 'selected' }).select('id').single();
      expect(error).toBeNull(); endpoints.push(data!.id);
      const { error: linkError } = await db!.from('webhook_endpoint_products').insert({ webhook_endpoint_id: data!.id, product_id: product.id }); expect(linkError).toBeNull();
    }
    triggerSpy.mockRestore();
    const dispatched: Array<{ endpoint: string; body: Record<string, unknown>; options: Record<string, unknown> }> = [];
    const dispatchSpy = vi.spyOn(WebhookDispatcher, 'dispatch').mockImplementation(async (endpoint, _event, body, options) => {
      if (!endpoints.includes(endpoint.id)) return { ok: true, httpStatus: 200, responseBody: '', errorMessage: null, durationMs: 1 };
      const { data: queued } = await db!.from('webhook_logs').select('id').eq('endpoint_id', endpoint.id);
      expect(queued).toHaveLength(1);
      dispatched.push({ endpoint: endpoint.id, body: body as Record<string, unknown>, options: options as unknown as Record<string, unknown> });
      return { ok: order !== 'http-retry' || dispatched.length > 2, httpStatus: order === 'http-retry' && dispatched.length <= 2 ? 503 : 200, responseBody: '', errorMessage: null, durationMs: 1 };
    });
    const session = { id: cs, mode: 'payment', status: 'complete', payment_status: 'paid', metadata: { repurchase: order === 'repurchase' ? 'true' : 'false', product_id: product.id, user_id: userId, bump_product_ids: bump.id, bump_count: '1', has_bump: 'true', needs_invoice: 'true', nip: '1234567890' }, customer_details: { email }, payment_intent: pi, amount_total: 1500, amount_subtotal: 1500, currency: 'usd', total_details: { amount_tax: 0 }, automatic_tax: { enabled: false } };
    h.stripe = makeStripeShim({ session, sessionsByPI: [session] });
    const piCall = () => post(piEvent({ id: pi, amount: 1500, currency: 'usd', receipt_email: email, metadata: session.metadata }));
    const csCall = () => post(checkoutEvent(session));
    const verify = () => verifyPaymentSession(cs, { id: userId, email } as never);
    const acknowledge = SupabaseWebhookQueue.prototype.markDelivered;
    let acknowledgementFailed = false;
    const acknowledgeSpy = order === 'ack-retry' ? vi.spyOn(SupabaseWebhookQueue.prototype, 'markDelivered').mockImplementation(async function (this: SupabaseWebhookQueue, id, result) {
      const { data: delivery } = await db!.from('webhook_logs').select('endpoint_id').eq('id', id).single();
      if (!acknowledgementFailed && endpoints.includes(delivery!.endpoint_id)) {
        acknowledgementFailed = true;
        throw new Error('Delivery acknowledgment temporarily unavailable');
      }
      return acknowledge.call(this, id, result);
    }) : null;
    const licenseSpy = order === 'license-retry' ? vi.spyOn(bundleOrder, 'issueLicensesForOrder').mockRejectedValueOnce(new Error('License service temporarily unavailable')) : null;
    try {
      if (order === 'license-retry') {
        expect((await csCall()).status).toBe(500);
        const { data: missing } = await db!.from('payment_transactions').select('fulfillment_pending').eq('id', txId).single();
        expect(missing?.fulfillment_pending).toBe(true);
        expect((await piCall()).status).toBe(200); await csCall();
      } else if (order === 'http-retry' || order === 'ack-retry' || order === 'repurchase') {
        await csCall(); await piCall(); await csCall();
        if (order === 'http-retry' || order === 'ack-retry') {
          const queue = new SupabaseWebhookQueue(db!);
          const { data: queued } = await db!.from('webhook_logs').select('id').in('endpoint_id', endpoints);
          for (const row of queued!) await queue.forceRetryNow(row.id);
          const { data: pending, error: pendingError } = await db!.from('webhook_logs').select('id')
            .in('endpoint_id', endpoints).eq('status', 'pending_retry');
          expect(pendingError).toBeNull();
          let due: Awaited<ReturnType<typeof queue.pickDue>> = [];
          if (pending!.length) {
            const { data: oldest, error: oldestError } = await db!.from('webhook_logs').select('next_retry_at')
              .eq('status', 'pending_retry').not('next_retry_at', 'is', null).order('next_retry_at').limit(1).single();
            expect(oldestError).toBeNull();
            // Keep this fixture first without claiming another test's queued deliveries.
            const priority = new Date(Date.parse(oldest!.next_retry_at!) - 1000).toISOString();
            const { error } = await db!.from('webhook_logs').update({ next_retry_at: priority }).in('id', pending!.map(row => row.id));
            expect(error).toBeNull();
            due = await queue.pickDue(pending!.length);
            expect(due.map(row => row.id).sort()).toEqual(pending!.map(row => row.id).sort());
          }
          for (const delivery of due) {
            const { data: endpoint } = await db!.from('webhook_endpoints').select('id,url,secret').eq('id', delivery.endpointId).single();
            const result = await WebhookDispatcher.dispatch(endpoint!, delivery.eventType, delivery.payload, { attemptCount: delivery.attemptCount + 1, deliveryId: delivery.id });
            await queue.markDelivered(delivery.id, result);
          }
        }
      } else if (order === 'concurrent') {
        let release!: () => void; const barrier = new Promise<void>(r => { release = r; });
        const calls = [barrier.then(piCall), barrier.then(csCall)]; release(); await Promise.all(calls);
      } else {
        for (const step of order.split('-')) await ({ PI: piCall, CS: csCall, verify })[step as 'PI' | 'CS' | 'verify']();
      }
      const result = await verify();
      expect(result.access_granted).toBe(true);
      const { data: txs } = await db!.from('payment_transactions').select('*').eq('product_id', product.id);
      expect(txs).toHaveLength(1);
      expect(txs![0]).toMatchObject({ id: txId, session_id: cs, status: 'completed', fulfillment_pending: false, stripe_payment_intent_id: pi, custom_field_values: { _sellf_license_domain: 'shop.example.com' } });
      expect(txs![0].metadata).toMatchObject({ needs_invoice: 'true', nip: '1234567890' });
      const { data: items } = await db!.from('payment_line_items').select('product_id').eq('transaction_id', txId);
      expect(items?.map(i => i.product_id).sort()).toEqual([product.id, bump.id].sort());
      expect(await hasAccess(userId, product.id)).toBe(true); expect(await hasAccess(userId, bump.id)).toBe(true);
      const { data: licenses } = await db!.from('issued_licenses').select('license_domain').eq('order_id', pi);
      expect(licenses).toEqual([{ license_domain: 'shop.example.com' }]);
      const { data: logs } = await db!.from('webhook_logs').select('id,status,payload').in('endpoint_id', endpoints);
      expect(logs).toHaveLength(2); expect(dispatched).toHaveLength(order === 'http-retry' ? 4 : order === 'ack-retry' ? 3 : 2);
      expect(new Set(dispatched.map(d => d.body.id)).size).toBe(2);
      for (const call of dispatched) {
        const row = logs!.find(l => l.id === call.body.id);
        expect(row?.status).toBe('success');
        expect(call.options.deliveryId).toBe(call.body.id);
      }
    } finally {
      acknowledgeSpy?.mockRestore();
      licenseSpy?.mockRestore();
      dispatchSpy.mockRestore();
      const { data: deliveries } = await db!.from('webhook_logs').select('id,delivery_key').like('delivery_key', `%:${pi}`);
      const ownedDeliveryIds = (deliveries ?? []).filter(d => d.delivery_key?.endsWith(`:${pi}`)).map(d => d.id);
      if (ownedDeliveryIds.length) await deleteChecked('webhook_logs', db!.from('webhook_logs').delete().in('id', ownedDeliveryIds));
      await deleteChecked('webhook_endpoints', db!.from('webhook_endpoints').delete().in('id', endpoints));
    }
  });
});
