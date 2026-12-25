// @vitest-environment happy-dom
/** The purchase event after payment reports the amount the page read from the paid order. */
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import PaymentStatusView from '@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView';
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
const show = (purchase?: { value: number; currency: string; eventRef?: string }) => render(createElement(NextIntlClientProvider,
  { locale: 'en', messages: en, timeZone: 'UTC' }, createElement(PaymentStatusView, {
    product, purchase, accessGranted: true, errorMessage: '', paymentStatus: 'completed', sessionId: 'cs_test_1' })));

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
