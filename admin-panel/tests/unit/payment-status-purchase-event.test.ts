// @vitest-environment happy-dom
/** The purchase event after payment reports the amount the page read from the paid order. */
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import PaymentStatusView from '@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView';
import { paidPurchase } from '@/lib/payment/paid-purchase';
vi.mock('server-only', () => ({}));
import en from '@/messages/en.json';

const track = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track }) }));
vi.mock('react-confetti', () => ({ default: () => null }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/hooks', () => ({ usePaymentStatus: () => ({
  countdown: 0, windowDimensions: { width: 0, height: 0 }, terms: {}, turnstile: {}, magicLink: {} }) }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/components', () => {
  const Empty = () => null;
  return { ErrorStatus: Empty, ProcessingStatus: Empty, SuccessStatus: Empty, MagicLinkStatus: Empty, PaymentStatusLayout: Empty };
});

const product = { id: 'main', name: 'Course', slug: 'course', description: '', icon: '', price: 99.99, currency: 'PLN' };
afterEach(() => { cleanup(); track.mockClear(); });
const show = (purchase?: { value: number; currency: string; eventRef?: string }, reference: { sessionId?: string; paymentIntentId?: string } = { sessionId: 'cs_test_1' }) => render(createElement(NextIntlClientProvider,
  { locale: 'en', messages: en, timeZone: 'UTC' }, createElement(PaymentStatusView, {
    product, purchase, accessGranted: true, errorMessage: '', paymentStatus: 'completed', ...reference })));

it('reports the order amount and currency, not the list price', () => {
  show({ value: 26.99, currency: 'EUR' });
  expect(track).toHaveBeenCalledTimes(1);
  expect(track).toHaveBeenCalledWith('purchase', expect.objectContaining({ transactionId: 'cs_test_1', value: 26.99, currency: 'EUR',
    items: [{ item_id: 'main', item_name: 'Course', price: 26.99, quantity: 1 }] }), 'purchase_cs_test_1');
});
it('sends no purchase without a readable amount', () => {
  show();
  expect(track).not.toHaveBeenCalled();
});

it('uses the stored session for both Pixel and the proxy transaction', () => {
  const session = 'cs_' + crypto.randomUUID();
  show({ value: 80, currency: 'PLN', eventRef: session }, { paymentIntentId: 'pi_' + crypto.randomUUID() });
  expect(track).toHaveBeenCalledWith('purchase', expect.objectContaining({ transactionId: session }), 'purchase_' + session);
});

const missingOrder = {
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
} as unknown as Parameters<typeof paidPurchase>[0];

it.each(['cs_', 'pi_'])('preserves verified %s identity without a stored order', async prefix => {
  const paymentIntentId = 'pi_' + crypto.randomUUID();
  const purchaseRef = prefix === 'pi_' ? paymentIntentId : prefix + crypto.randomUUID();
  const verified = { amount: 8000, currency: 'pln', purchaseRef };
  show(await paidPurchase(missingOrder, { paymentIntentId }, verified), { paymentIntentId });
  expect(track).toHaveBeenCalledWith('purchase', expect.objectContaining({ transactionId: purchaseRef, value: 80 }), 'purchase_' + purchaseRef);
});

it('skips an unresolved intent when the order is missing', async () => {
  const paymentIntentId = 'pi_' + crypto.randomUUID();
  expect(await paidPurchase(missingOrder, { paymentIntentId }, { amount: 8000, currency: 'pln' })).toBeUndefined();
});

it('uses the same invoice for subscription session and intent returns, including zero totals', async () => {
  const sessionId = 'cs_' + crypto.randomUUID();
  const paymentIntentId = 'pi_' + crypto.randomUUID();
  const invoice = 'in_' + crypto.randomUUID();
  const receipt = { amount_total: 0, currency: 'pln', scenario: 'subscription_guest', purchaseRef: invoice };
  for (const order of [{ sessionId }, { paymentIntentId }]) {
    const purchase = await paidPurchase(missingOrder, order, { ...receipt, session_id: order.sessionId ?? invoice });
    expect(purchase).toEqual({ value: 0, currency: 'PLN', eventRef: invoice });
  }
  expect(await paidPurchase(missingOrder, { sessionId }, { ...receipt, purchaseRef: undefined })).toBeUndefined();
});

it.each(['cs_test_1', 'cs_test_2'])('retires only the payment shown on the receipt when the saved session is %s', session => {
  const key = 'sellf:checkout-session:course';
  const managed = 'sellf:managed-session:course';
  const pair = JSON.stringify({ clientSecret: session + '_secret_value', bindingToken: 'binding', userId: null });
  window.sessionStorage.setItem(key, pair);
  window.localStorage.setItem(managed, pair);
  try {
    show();
    const expected = session === 'cs_test_1' ? null : pair;
    expect(window.sessionStorage.getItem(key)).toBe(expected);
    expect(window.localStorage.getItem(managed)).toBe(expected);
  } finally { window.sessionStorage.removeItem(key); window.localStorage.removeItem(managed); }
});
