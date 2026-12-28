// @vitest-environment happy-dom
/**
 * Seller opens an order by number/link, refunds part of it, and issues a license from it.
 * @see src/components/admin/PaymentTransactionsTable.tsx
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import PaymentTransactionsTable from '@/components/admin/PaymentTransactionsTable';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import { ISSUE_REFUND_ERRORS } from '@/lib/refunds/issue';
import type { PaymentTransaction } from '@/types/payment';

const { processRefund } = vi.hoisted(() => ({ processRefund: vi.fn() }));
vi.mock('@/lib/actions/payment', () => ({ processRefund }));
vi.mock('@/lib/actions/payment-details', () => ({
  getPaymentDetailSections: async () => ({ success:true, data:{
    disputes: { success:true, data:[] },
    partners: { success:true, data:[] },
    event: { success:true, data:null },
    license: { success:true, data:{email:'jan@example.com',productId:'prod-1',licenseId:null} },
    attribution: { success:true, data:null },
  } }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => values ? `${key}:${JSON.stringify(values)}` : key,
  useLocale: () => 'pl',
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/components/admin/BankTransferSection', () => ({ default: () => null }));
vi.mock('@/components/admin/InvoiceSection', () => ({ default: () => 'invoice-section' }));
vi.mock('@/components/admin/OrderDetailsSection', () => ({ default: () => null }));
afterEach(() => { cleanup(); processRefund.mockReset(); vi.mocked(toast.error).mockReset(); });

const tx = {
  id: '11111111-2222-3333-4444-555555555555', order_number: 1300, customer_email: 'jan@example.com',
  // Shape returned by GET /api/v1/payments: the product id lives under product.id, not product_id.
  user_id: null, product: { id: 'prod-1', name: 'Kurs', slug: 'kurs' }, amount: 7000, refunded_amount: 0,
  currency: 'pln', status: 'completed', stripe_payment_intent_id: 'pi_123', session_id: 'cs_123',
  created_at: '2026-11-01T10:00:00Z', line_items: [], metadata: {},
} as unknown as PaymentTransaction;

it('shows the order number and opens the order given in the URL @J191 @J193', async () => {
  await act(async () => { render(createElement(PaymentTransactionsTable, { transactions: [tx], initialDetailsId: tx.id })); });
  expect(screen.getAllByText('#1300').length).toBeGreaterThan(0);
  expect(screen.getByText('transactionDetails')).toBeTruthy();
  const link = screen.getByRole('link', { name: 'issueLicense' }) as HTMLAnchorElement;
  expect(link.getAttribute('href')).toBe('/dashboard/licenses?email=jan%40example.com&product=prod-1');
});

it('refunds a partial amount and blocks more than what remains @J192', async () => {
  processRefund.mockResolvedValue({ success: true, message: 'ok' });
  render(createElement(PaymentTransactionsTable, { transactions: [tx] }));
  fireEvent.click(screen.getByText('refund'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'requested_by_customer' } });
  const amount = screen.getByLabelText(/amountLabel/);
  fireEvent.change(amount, { target: { value: '70,01' } });
  expect(screen.getByRole('alert').textContent).toMatch(/ExceedsRemaining/);
  // Above the rest the button names no amount (neither "full" nor a partial sum) and stays disabled.
  const submit = screen.getByRole('button', { name: 'refundSentence' }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.change(amount, { target: { value: '25' } });
  expect((screen.getByRole('button', { name: /partialRefund/ }) as HTMLButtonElement).disabled).toBe(false);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /partialRefund/ })); });
  expect(processRefund).toHaveBeenCalledWith(expect.objectContaining({ transactionId: tx.id, amount: 2500, reason: 'requested_by_customer', idempotencyKey: expect.any(String) }));
});

it('an empty amount refunds the full remaining amount', async () => {
  processRefund.mockResolvedValue({ success: true, message: 'ok' });
  render(createElement(PaymentTransactionsTable, { transactions: [{ ...tx, refunded_amount: 2000 } as PaymentTransaction] }));
  fireEvent.click(screen.getByText('refund'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'duplicate' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /fullRefundSentence/ })); });
  expect(processRefund).toHaveBeenCalledWith(expect.objectContaining({ transactionId: tx.id, amount: 5000, reason: 'duplicate' }));
});

it('records a bank transfer refund only after the seller confirms sending the money', async () => {
  processRefund.mockResolvedValue({ success: true, message: 'ok' });
  render(createElement(PaymentTransactionsTable, { transactions: [{ ...tx, payment_provider: 'bank_transfer', stripe_payment_intent_id: null }] }));
  fireEvent.click(screen.getByText('refund'));
  expect(screen.getByText(/transferInstruction/)).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'requested_by_customer' } });
  const record = screen.getByRole('button', { name: 'transferRecord' }) as HTMLButtonElement;
  expect(record.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  await act(async () => { fireEvent.click(record); });
  expect(processRefund).toHaveBeenCalledWith(expect.objectContaining({ transactionId: tx.id, amount: 7000, bankTransferSent: true }));
});

it('a repeated submit of the same dialog sends the same request key', async () => {
  processRefund.mockResolvedValue({ success: false, message: 'timeout' });
  render(createElement(PaymentTransactionsTable, { transactions: [tx] }));
  fireEvent.click(screen.getByText('refund'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'duplicate' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /fullRefundSentence/ })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /fullRefundSentence/ })); });
  expect(processRefund).toHaveBeenCalledTimes(2);
  expect(processRefund.mock.calls[0][0].idempotencyKey).toBe(processRefund.mock.calls[1][0].idempotencyKey);
});

it('explains that a JPY refund must use whole units and permits a corrected amount', () => {
  render(createElement(PaymentTransactionsTable, { transactions: [{ ...tx, currency: 'JPY', amount: 200 }] }));
  fireEvent.click(screen.getByText('refund'));
  const input = screen.getByLabelText(/amountLabel/);
  fireEvent.change(input, { target: { value: '0.5' } });
  expect(screen.getByRole('alert').textContent).toMatch(/amountInvalidWhole/);
  expect(document.getElementById(input.getAttribute('aria-describedby')!.split(' ').at(-1)!)?.textContent).toMatch(/amountInvalidWhole/);
  fireEvent.change(input, { target: { value: '100' } });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('retains the refund action for a bank-transfer order paid online through Stripe', () => {
  render(createElement(PaymentTransactionsTable, { transactions: [{ ...tx, payment_provider: 'bank_transfer' }] }));
  expect(screen.getByRole('button', { name: 'refund' })).toBeTruthy();
});

it('shows a refund that Stripe failed on the order row and in its details @J34', async () => {
  // W376: the full refund failed, the money stayed with the seller and the order reads completed again.
  const failedRefund = { ...tx, refund: { id: 're_failed', status: 'failed', amount: 0 } } as unknown as PaymentTransaction;
  await act(async () => { render(createElement(PaymentTransactionsTable, { transactions: [failedRefund], initialDetailsId: tx.id })); });
  expect(screen.getAllByText('refundFailed:{"id":"re_failed"}').length).toBe(2);
});

it('describes a failed refund of a subscription order: paid, subscription cancelled, access removed', async () => {
  const failed = { ...tx, subscription_id: 'sub-row-1', refund: { id: 're_failed', status: 'failed', amount: 0 } } as unknown as PaymentTransaction;
  await act(async () => { render(createElement(PaymentTransactionsTable, { transactions: [failed], initialDetailsId: tx.id })); });
  // Owner decision (W393a-4): "Completed" next to a buyer without access carries a short note at the status,
  // in the row and in the details; the details also explain the failed refund.
  for (const note of screen.getAllByText('subscriptionEndedNote')) {
    expect((note.closest('td') ?? note.parentElement)?.textContent).toContain('statuses.completed');
  }
  expect(screen.getAllByText('subscriptionEndedNote')).toHaveLength(2);
  expect(screen.getAllByText('refundFailedSubscription:{"id":"re_failed"}')).toHaveLength(1);
});

it('names a refund that is no longer possible in the panel language and shows the order as it is now', async () => {
  processRefund.mockResolvedValue({ success: false, message: 'Refund failed', errorCode: 'not_refundable' });
  const onRefreshData = vi.fn();
  render(createElement(PaymentTransactionsTable, { transactions: [tx], onRefreshData }));
  fireEvent.click(screen.getByText('refund'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'duplicate' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /fullRefundSentence/ })); });
  expect(toast.error).toHaveBeenCalledWith('errors.not_refundable');
  expect(onRefreshData).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: /fullRefundSentence/ })).toBeNull();
});

it('has a Polish and an English message for every refund refusal', () => {
  for (const messages of [en, pl]) {
    const errors = (messages.admin.payments.refund as { errors?: Record<string, string> }).errors ?? {};
    expect(ISSUE_REFUND_ERRORS.filter(code => !errors[code])).toEqual([]);
  }
  expect(pl.admin.payments.refund).not.toEqual(en.admin.payments.refund);
});

it.each([['stripe', true], ['free', false]])('an order from %s shows the invoice section: %s', async (payment_provider, shown) => {
  await act(async () => { render(createElement(PaymentTransactionsTable, { transactions: [{ ...tx, payment_provider } as PaymentTransaction], initialDetailsId: tx.id })); });
  expect(screen.getByText('transactionDetails')).toBeTruthy();
  expect(document.body.textContent?.includes('invoice-section')).toBe(shown);
});
