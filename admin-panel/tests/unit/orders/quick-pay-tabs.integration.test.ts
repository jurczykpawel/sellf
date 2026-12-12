/**
 * "Pay online" clicked in two tabs of the same unpaid transfer order: both tabs end on the one open payment
 * attempt (the same Stripe page) or get a readable "already starting" state, never an expired page or a 500.
 * The Stripe stand-in follows Stripe's idempotency rules: a replay with identical parameters returns the saved
 * session, a replay while the first request runs answers 409, other parameters are refused; a key Stripe has not
 * seen is validated like a new request (expires_at at least 30 minutes ahead of Stripe's clock).
 * @see lib/orders/quick-pay.ts, app/api/orders/[orderId]/pay/route.ts
 */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';
import { createQuickPaySession, QuickPayInProgressError } from '@/lib/orders/quick-pay';
import type Stripe from 'stripe';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

function stripeStandIn(createDelayMs: number, clock: () => number = Date.now) {
  const saved = new Map<string, { params: string; session?: Stripe.Checkout.Session; running: boolean }>();
  const expired = new Set<string>();
  const create = vi.fn(async (params: Stripe.Checkout.SessionCreateParams, options: Stripe.RequestOptions) => {
    const key = options.idempotencyKey!, body = JSON.stringify(params), previous = saved.get(key);
    if (previous?.running) throw Object.assign(new Error('Another request with this key is running'), { statusCode: 409, type: 'StripeIdempotencyError' });
    if (previous && previous.params !== body) throw Object.assign(new Error('Keys can only be reused with the same parameters'), { statusCode: 400, type: 'StripeIdempotencyError' });
    if (previous?.session) return previous.session;
    // Validation errors are not saved under the key.
    if (params.expires_at! < Math.floor((clock() + 30 * 60000) / 1000) - 5)
      throw Object.assign(new Error('The expires_at timestamp must be at least 30 minutes from now'), { statusCode: 400, type: 'StripeInvalidRequestError', param: 'expires_at' });
    const entry = { params: body, running: true } as { params: string; session?: Stripe.Checkout.Session; running: boolean };
    saved.set(key, entry);
    await new Promise(resolve => setTimeout(resolve, createDelayMs));
    const id = `cs_test_${randomUUID().replaceAll('-', '')}`;
    entry.session = { id, url: `https://checkout.stripe.com/c/pay/${id}` } as Stripe.Checkout.Session;
    entry.running = false;
    return entry.session;
  });
  const expire = vi.fn(async (id: string) => { expired.add(id); return {} as Stripe.Checkout.Session; });
  return { stripe: { checkout: { sessions: { create, expire } } } as unknown as Stripe, create, expired };
}

async function unpaidOrder() {
  const product = randomUUID(), id = randomUUID();
  expect((await db.from('products').insert({ id: product, slug: `quick-tabs-${product}`, name: 'Two tabs', price: 80, currency: 'PLN' })).error).toBeNull();
  cleanup.push(() => db.from('products').delete().eq('id', product));
  expect((await db.from('payment_transactions').insert({ id, product_id: product, customer_email: `${id}@example.com`, amount: 8000, currency: 'PLN',
    status: 'awaiting_payment', payment_provider: 'bank_transfer', pricing_snapshot_version: 1 })).error).toBeNull();
  cleanup.push(() => db.from('payment_transactions').delete().eq('id', id));
  cleanup.push(() => db.from('order_payment_attempts').delete().eq('transaction_id', id));
  return { id, payment_provider: 'bank_transfer', status: 'awaiting_payment', amount: 8000, currency: 'PLN', product_id: product, coupon_id: null, order_number: 1, customer_email: `${id}@example.com` };
}

const quote = { mode: 'settle' as const, amount: 8000, currency: 'PLN' };
const opts = (now: Date) => ({ baseUrl: 'https://shop.example', returnUrl: 'https://shop.example/pl/order/x/transfer?token=t', now, productName: 'Two tabs' });

it('a second tab that clicks while the first is still preparing the page gets a readable state, and the first page stays open @J790', async () => {
  const tx = await unpaidOrder(), { stripe, expired } = stripeStandIn(300);
  const now = new Date();
  const [first, second] = await Promise.allSettled([
    createQuickPaySession(db, stripe, tx, quote, opts(now)),
    new Promise(resolve => setTimeout(resolve, 100)).then(() => createQuickPaySession(db, stripe, tx, quote, opts(new Date(now.getTime() + 100)))),
  ]);
  expect(first.status).toBe('fulfilled');
  const url = (first as PromiseFulfilledResult<{ url: string }>).value.url;
  if (second.status === 'rejected') expect(second.reason).toBeInstanceOf(QuickPayInProgressError);
  else expect(second.value.url).toBe(url);
  expect(expired.size).toBe(0);
  const attempts = await db.from('order_payment_attempts').select('status,checkout_url').eq('transaction_id', tx.id);
  expect(attempts.data).toEqual([{ status: 'open', checkout_url: url }]);
  // Once the page is ready, the second tab joins the same payment.
  expect(await createQuickPaySession(db, stripe, tx, quote, opts(new Date(now.getTime() + 1500)))).toEqual({ url });
});

it('a second tab whose Stripe replay returns the page the first tab has not saved yet joins that page @J790', async () => {
  const tx = await unpaidOrder(), { stripe, expired } = stripeStandIn(0);
  const now = new Date();
  // The first tab saves its Stripe page slowly; the second tab clicks one second later (another clock reading).
  const slowSave = new Proxy(db, { get: (target, prop) => prop !== 'rpc' ? Reflect.get(target, prop)
    : async (name: string, args: object) => {
      if (name === 'attach_order_payment_session') await new Promise(resolve => setTimeout(resolve, 300));
      return target.rpc(name as never, args as never);
    } });
  const [first, second] = await Promise.all([
    createQuickPaySession(slowSave, stripe, tx, quote, opts(now)),
    new Promise(resolve => setTimeout(resolve, 100)).then(() => createQuickPaySession(db, stripe, tx, quote, opts(new Date(now.getTime() + 1000)))),
  ]);
  expect(second).toEqual(first);
  expect(expired.size).toBe(0);
  expect((await db.from('order_payment_attempts').select('status,checkout_url').eq('transaction_id', tx.id)).data)
    .toEqual([{ status: 'open', checkout_url: first.url }]);
});

it('a click after a first request that never reached Stripe opens a new payment page instead of a lasting "in progress" @J790', async () => {
  const tx = await unpaidOrder(), t0 = Date.now();
  let clock = t0;
  const { stripe, create } = stripeStandIn(0, () => clock);
  create.mockRejectedValueOnce(Object.assign(new Error('Connection error'), { type: 'StripeConnectionError' }));
  await expect(createQuickPaySession(db, stripe, tx, quote, opts(new Date(t0)))).rejects.toThrow('Connection error');
  clock = t0 + 2 * 60000;
  const page = await createQuickPaySession(db, stripe, tx, quote, opts(new Date(clock)));
  expect(page.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
  const attempts = await db.from('order_payment_attempts').select('status,checkout_url,expires_at').eq('transaction_id', tx.id).order('created_at');
  expect(attempts.data!.map(a => a.status)).toEqual(['expired', 'open']);
  expect(attempts.data![1].checkout_url).toBe(page.url);
  expect(Date.parse(attempts.data![1].expires_at)).toBe(clock + 30 * 60000);
});

it('a second click that Stripe refuses for another reason reports that error, not a payment in progress @J790', async () => {
  const tx = await unpaidOrder(), { stripe, create } = stripeStandIn(0);
  const refusal = Object.assign(new Error('Stripe is unavailable'), { statusCode: 500, type: 'StripeAPIError' });
  create.mockRejectedValueOnce(Object.assign(new Error('Connection error'), { type: 'StripeConnectionError' })).mockRejectedValueOnce(refusal);
  const now = new Date();
  await expect(createQuickPaySession(db, stripe, tx, quote, opts(now))).rejects.toThrow('Connection error');
  const second = createQuickPaySession(db, stripe, tx, quote, opts(new Date(now.getTime() + 1000)));
  await expect(second).rejects.toBe(refusal);
});
