// @vitest-environment happy-dom
/** W365: an unpaid transfer order offers no refund (no request button, no "Refundable" line label); an approved request is final. */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'buyer' }, loading: false }) }));
vi.mock('@/components/DashboardLayout', () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/MySubscriptions', () => ({ default: () => null }));
const purchase = {
  transaction_id: 'order', product_id: 'product', product_name: 'Transfer order', amount: 4700, currency: 'PLN',
  status: 'awaiting_payment', purchase_date: new Date().toISOString(), is_refundable: true, refund_period_days: 14,
  refund_eligible: false, refund_request_status: null, refunded_amount: 0,
};
const line = { id: 'line', transaction_id: 'order', product_id: 'product', item_type: 'main_product', product_name: 'Course line',
  quantity: 1, total_price: 47, currency: 'PLN', is_refundable: true, refund_period_days: 14 };
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({
  rpc: async () => ({ data: [purchase], error: null }),
  from: (table: string) => ({ select: (columns: string) => ({ in: async () => ({
    data: table === 'payment_line_items' || table === 'products'
      ? [Object.fromEntries(columns.split(',').map(key => key.trim()).map(key => [key, key === 'id' && table === 'products' ? 'product' : line[key as keyof typeof line]]))]
      : [],
    error: null,
  }) }) }),
}) }));
import MyPurchasesPage from '@/app/[locale]/my-purchases/page';

afterEach(cleanup);

it.each(['pl', 'en'] as const)('offers no refund for an unpaid transfer order in %s', async locale => {
  const messages = locale === 'pl' ? pl : en;
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(MyPurchasesPage)));
  await screen.findByText('Course line');
  expect(screen.getByText(messages.myPurchases.statusAwaitingPayment)).toBeTruthy();
  expect(screen.queryByRole('button', { name: messages.myPurchases.requestRefund })).toBeNull();
  expect(screen.queryByText(messages.myPurchases.lineItemRefundable)).toBeNull();
  expect(screen.queryByText(messages.myPurchases.refundPeriodExpired)).toBeNull();
});

it.each(['pl', 'en'] as const)('shows an approved request on a paid order as final in %s', async locale => {
  const messages = locale === 'pl' ? pl : en;
  const unpaid = { ...purchase };
  Object.assign(purchase, { status: 'completed', refund_eligible: true, refund_request_status: 'approved' });
  try {
    render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(MyPurchasesPage)));
    await screen.findByText(messages.myPurchases.refundApproved);
    expect(screen.queryByRole('button', { name: messages.myPurchases.requestRefund })).toBeNull();
  } finally {
    Object.assign(purchase, unpaid);
  }
});
