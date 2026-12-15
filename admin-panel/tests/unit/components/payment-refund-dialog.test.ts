// @vitest-environment happy-dom
/** The seller's refund dialog in Payments says what each choice does before the refund is made (PL/EN).
 * @see src/components/admin/PaymentTransactionsTable.tsx
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import PaymentTransactionsTable from '@/components/admin/PaymentTransactionsTable';
import { formatPrice } from '@/lib/constants';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { PaymentTransaction } from '@/types/payment';

const { processRefund } = vi.hoisted(() => ({ processRefund: vi.fn() }));
vi.mock('@/lib/actions/payment', () => ({ processRefund }));
vi.mock('@/lib/actions/payment-details', () => ({ getPaymentDetailSections: async () => ({ success: false }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/components/admin/BankTransferSection', () => ({ default: () => null }));
vi.mock('@/components/admin/InvoiceSection', () => ({ default: () => null }));
vi.mock('@/components/admin/OrderDetailsSection', () => ({ default: () => null }));
afterEach(() => { cleanup(); processRefund.mockReset(); });

const card = {
  id: '11111111-2222-3333-4444-555555555555', order_number: 1300, customer_email: 'jan@example.com', user_id: null,
  product: { id: 'prod-1', name: 'Kurs', slug: 'kurs' }, amount: 7000, refunded_amount: 0, currency: 'pln', status: 'completed',
  stripe_payment_intent_id: 'pi_123', session_id: 'cs_123', created_at: '2026-11-01T10:00:00Z', line_items: [], metadata: {},
} as unknown as PaymentTransaction;
const transfer = { ...card, payment_provider: 'bank_transfer', stripe_payment_intent_id: null } as unknown as PaymentTransaction;

const messagesFor = (locale: 'pl' | 'en') => (locale === 'pl' ? pl : en);
const view = (locale: 'pl' | 'en', transaction: PaymentTransaction) => createElement(NextIntlClientProvider, { locale, messages: messagesFor(locale), timeZone: 'UTC' },
  createElement(PaymentTransactionsTable, { transactions: [transaction] }));
const open = (locale: 'pl' | 'en', transaction: PaymentTransaction) => {
  const utils = render(view(locale, transaction));
  const m = messagesFor(locale).admin.payments;
  fireEvent.click(screen.getByRole('button', { name: m.transactions.refund }));
  return { ...utils, r: m.refund };
};

it.each(['pl', 'en'] as const)('warns before a Stripe refund marked as fraud blocks the card and e-mail in %s', locale => {
  const { r } = open(locale, card);
  const reason = screen.getByLabelText(r.reason);
  fireEvent.change(reason, { target: { value: 'duplicate' } });
  expect(screen.queryByText(r.fraudWarning)).toBeNull();
  fireEvent.change(reason, { target: { value: 'fraudulent' } });
  expect(screen.getByText(r.fraudWarning)).toBeTruthy();
});

it('does not warn about the Stripe block list for a bank transfer refund', () => {
  const { r } = open('pl', transfer);
  fireEvent.change(screen.getByLabelText(r.reason), { target: { value: 'fraudulent' } });
  expect(screen.queryByText(r.fraudWarning)).toBeNull();
});

it.each(['pl', 'en'] as const)('does not offer a full refund for an amount above the rest in %s', locale => {
  const { r } = open(locale, card);
  fireEvent.change(screen.getByLabelText(r.reason), { target: { value: 'duplicate' } });
  fireEvent.change(screen.getByLabelText(r.amountLabel.replace('{currency}', 'PLN')), { target: { value: '70,01' } });
  expect(screen.queryByRole('button', { name: r.fullRefundSentence })).toBeNull();
  const dialog = screen.getByRole('dialog');
  expect((within(dialog).getByRole('button', { name: r.refundSentence }) as HTMLButtonElement).disabled).toBe(true);
});

it.each(['pl', 'en'] as const)('asks again to confirm the bank transfer when the amount changes in %s', locale => {
  const { r, rerender } = open(locale, transfer);
  fireEvent.change(screen.getByLabelText(r.reason), { target: { value: 'requested_by_customer' } });
  const confirmed = () => (screen.getByRole('checkbox') as HTMLInputElement).checked;
  fireEvent.click(screen.getByRole('checkbox'));
  expect(confirmed()).toBe(true);
  fireEvent.change(screen.getByLabelText(r.amountLabel.replace('{currency}', 'PLN')), { target: { value: '20' } });
  expect(confirmed()).toBe(false);
  expect((screen.getByRole('button', { name: r.transferRecord }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(r.amountLabel.replace('{currency}', 'PLN')), { target: { value: '' } });
  fireEvent.click(screen.getByRole('checkbox'));
  expect(confirmed()).toBe(true);
  // Another refund was recorded meanwhile: the list now shows less left to refund.
  rerender(view(locale, { ...transfer, refunded_amount: 2000 } as PaymentTransaction));
  expect(confirmed()).toBe(false);
  expect(screen.getByRole('checkbox').closest('label')!.textContent).toContain(formatPrice(50, 'PLN', locale));
});

it('sends the seller\'s note with the refund', async () => {
  processRefund.mockResolvedValue({ success: true, message: 'ok' });
  const { r } = open('pl', card);
  fireEvent.change(screen.getByLabelText(r.reason), { target: { value: 'requested_by_customer' } });
  fireEvent.change(screen.getByLabelText(r.noteLabel), { target: { value: '  Zwrot po rozmowie telefonicznej  ' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: r.fullRefundSentence })); });
  expect(processRefund).toHaveBeenCalledWith(expect.objectContaining({ reason: 'requested_by_customer', note: 'Zwrot po rozmowie telefonicznej' }));
});
