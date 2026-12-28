// @vitest-environment happy-dom
/** The browser purchase event of the payment page reports the money and the event ID of the server event. */
import { createElement, type ReactElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';

const state = vi.hoisted(() => ({ user: null as null | { id: string; email: string }, session: null as unknown, intent: null as unknown, subscription: null as unknown }));
const track = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); }, useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/server', async () => {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  return { createClient: async () => {
    const db = createAdminClient();
    db.auth.getUser = vi.fn().mockImplementation(async () => ({ data: { user: state.user }, error: null }));
    return db;
  } };
});
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({
  paymentIntents: { retrieve: async () => state.intent },
  checkout: { sessions: { retrieve: async () => state.session, list: async () => ({ data: [state.session] }) } },
}) }));
vi.mock('@/lib/services/fulfill-paid-order', async original => ({
  ...await original<typeof import('@/lib/services/fulfill-paid-order')>(), fulfillStripeOrder: async () => {},
}));
vi.mock('@/lib/payment/verify-payment', async original => {
  const actual = await original<typeof import('@/lib/payment/verify-payment')>();
  // A subscription receipt is shown before its invoice is stored.
  return { ...actual, verifyPaymentSession: async (...args: Parameters<typeof actual.verifyPaymentSession>) =>
    (state.subscription as Awaited<ReturnType<typeof actual.verifyPaymentSession>> | null) ?? actual.verifyPaymentSession(...args) };
});
vi.mock('@/lib/services/free-product-access', () => ({ grantFreeProductAccess: async () => ({ accessGranted: true }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track }) }));
vi.mock('react-confetti', () => ({ default: () => null }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/hooks', () => ({ usePaymentStatus: () => ({
  countdown: 0, windowDimensions: { width: 0, height: 0 }, terms: {}, turnstile: {}, magicLink: {} }) }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/components', () => {
  const Empty = () => null;
  return { ErrorStatus: Empty, ProcessingStatus: Empty, SuccessStatus: Empty, MagicLinkStatus: Empty, PaymentStatusLayout: Empty };
});

import PaymentStatusPage from '@/app/[locale]/p/[slug]/payment-status/page';
import { serverPurchaseConversion } from '@/lib/services/fulfill-paid-order';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const slug = `buy-event-${crypto.randomUUID()}`;
let product: string;
beforeAll(async () => {
  product = (await db.from('products').insert({ name: 'Event course', slug, price: 100, currency: 'PLN', is_active: true }).select('id').single().throwOnError()).data!.id;
});
afterAll(async () => {
  await db.from('user_product_access').delete().eq('product_id', product).throwOnError();
  await db.from('payment_transactions').delete().eq('product_id', product).throwOnError();
  await db.from('products').delete().eq('id', product).throwOnError();
});
beforeEach(() => { Object.assign(state, { user: null, session: null, intent: null, subscription: null }); });
afterEach(() => { cleanup(); track.mockClear(); });

/** Opens the real page and lets the view it returns run its effects. */
async function open(search: Record<string, string>) {
  // The payment verification refuses to run where a browser window exists.
  vi.stubGlobal('window', undefined);
  const page = await PaymentStatusPage({ params: Promise.resolve({ locale: 'en', slug }), searchParams: Promise.resolve(search) })
    .finally(() => vi.unstubAllGlobals()) as ReactElement;
  render(createElement(NextIntlClientProvider, { locale: 'en', messages: en, timeZone: 'UTC' }, page));
  return track.mock.calls.filter(([name]) => name === 'purchase');
}

const ref = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;
async function order(amount: number, currency = 'PLN', extra: object = {}) {
  const row = { product_id: product, session_id: ref('cs_test'), customer_email: `${ref('buy')}@example.com`, amount, currency, status: 'completed', ...extra };
  await db.from('payment_transactions').insert(row).throwOnError();
  return row;
}
/** What `fulfillPaidOrder` sends for the same order. */
const server = (row: { session_id: string; amount: number; currency: string }) => serverPurchaseConversion({
  kind: 'stripe', txId: 'unused', sessionId: row.session_id, consent: 'marketing', productId: product, productName: 'Event course',
  slug, amount: row.amount, currency: row.currency, email: 'x@example.com', baseUrl: 'http://localhost',
})!;
function expectServerEvent(calls: unknown[][], sent: ReturnType<typeof server>) {
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toMatchObject({ value: sent.value, currency: sent.currency, items: sent.items });
  expect(calls[0][2]).toBe(sent.eventId);
}

describe('browser purchase event', () => {
  it.each([
    ['coupon', 8000, 'PLN'], ['pay what you want', 1234, 'PLN'], ['3 pieces', 30000, 'PLN'], ['order bump', 13000, 'PLN'],
    ['converted', 2699, 'EUR'],
  ] as const)('%s', async (kind, amount, currency) => {
    const row = await order(amount, currency, kind === 'converted'
      ? { base_currency: 'PLN', base_amount: 11744, fx_rate: 0.2298162, fx_rate_mid: 0.2298162, fx_margin_bps: 0, fx_source: 'ecb', fx_rate_at: new Date().toISOString() } : {});
    expectServerEvent(await open({ session_id: row.session_id }), server(row));
  });

  it('opened by payment intent: the event ID of the order session', async () => {
    const row = await order(8000, 'PLN', { stripe_payment_intent_id: ref('pi') });
    state.intent = { id: row.stripe_payment_intent_id, status: 'succeeded', amount: 8000, currency: 'pln', receipt_email: row.customer_email,
      metadata: { product_id: product, email: row.customer_email }, created: Math.floor(Date.now() / 1000) };
    state.session = { id: row.session_id, metadata: {}, amount_subtotal: 8000 };
    expectServerEvent(await open({ payment_intent: row.stripe_payment_intent_id as string }), server(row));
  });

  it('subscription shown before its invoice is stored: the amount Stripe charged', async () => {
    const id = ref('cs_test');
    const invoice = ref('in');
    state.subscription = { session_id: id, purchaseRef: invoice, status: 'complete', payment_status: 'paid', amount_total: 4900, currency: 'pln', customer_email: 'sub@example.com', created: Math.floor(Date.now() / 1000),
      scenario: 'subscription_guest', is_guest_purchase: true, send_magic_link: true, requires_login: true, metadata: { product_id: product } };
    expectServerEvent(await open({ session_id: id }), server({ session_id: invoice, amount: 4900, currency: 'pln' }));
  });

  it('no readable amount: no purchase with a made-up one', async () => {
    const id = ref('cs_test');
    state.subscription = { session_id: id, status: 'complete', payment_status: 'paid', customer_email: 'sub@example.com', created: Math.floor(Date.now() / 1000),
      scenario: 'subscription_guest', is_guest_purchase: true, send_magic_link: true, requires_login: true, metadata: { product_id: product } };
    expect(await open({ session_id: id })).toEqual([]);
  });

  it('free access: zero', async () => {
    const user = (await db.auth.admin.createUser({ email: `${ref('free')}@example.com`, email_confirm: true })).data.user!;
    try {
      await db.from('user_product_access').insert({ user_id: user.id, product_id: product }).throwOnError();
      state.user = { id: user.id, email: user.email! };
      const calls = await open({});
      expect(calls).toHaveLength(1);
      expect(calls[0][1]).toMatchObject({ value: 0, currency: 'PLN', items: [{ item_id: product, item_name: 'Event course', price: 0, quantity: 1 }] });
    } finally {
      await db.auth.admin.deleteUser(user.id);
    }
  });
});
