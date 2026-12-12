// @vitest-environment happy-dom
/** The admin marks an awaiting payment decided from the panel; the row leaves the list (W360r). */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  getPaymentsNeedingReconciliation: vi.fn(),
  resolvePaymentReconciliation: vi.fn(),
}));
vi.mock('@/lib/actions/payments-reconciliation', () => actions);
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => values ? `${key} ${JSON.stringify(values)}` : key,
  useFormatter: () => ({ dateTime: () => 'date', number: () => 'amount' }),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const payment = (id: string) => ({ id, paymentId: `pi_${id}`, sessionId: null, productId: 'prod', productName: null as string | null, amount: 1000, currency: 'PLN',
  customerEmail: `${id}@example.com`, reason: 'product_deleted', orderNumber: null, recordedAt: '2026-12-01T10:00:00Z', disputes: [], disputeOpen: false });

it('removes a payment the admin marked as decided and keeps it when that fails', async () => {
  const { default: Panel } = await import('@/components/admin/PaymentsReconciliationPanel');
  actions.getPaymentsNeedingReconciliation.mockResolvedValue({ success: true, data: [payment('a'), payment('b')] });
  actions.resolvePaymentReconciliation.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false, error: 'x' });
  render(createElement(Panel));
  await act(async () => {});
  const buttons = screen.getAllByRole('button', { name: /^markResolved/ });
  expect(buttons).toHaveLength(2);
  await act(async () => { fireEvent.click(buttons[0]); });
  expect(actions.resolvePaymentReconciliation).toHaveBeenCalledWith('a');
  expect(screen.queryByText('a@example.com')).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^markResolved/ })); });
  expect(screen.getByText('b@example.com')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('resolveFailed');
});

it('shows a dispute recorded on the payment and holds the decision while it is open', async () => {
  const { default: Panel } = await import('@/components/admin/PaymentsReconciliationPanel');
  const dispute = { id: 'dp_1', status: 'needs_response', closed: false, amount: 1000, currency: 'PLN', reason: 'fraudulent', created: '2026-12-02T10:00:00Z' };
  actions.getPaymentsNeedingReconciliation.mockResolvedValue({ success: true,
    data: [{ ...payment('open'), disputes: [dispute], disputeOpen: true }, { ...payment('closed'), disputes: [{ ...dispute, id: 'dp_2', status: 'lost', closed: true }] }] });
  render(createElement(Panel));
  await act(async () => {});
  const items = screen.getAllByTestId('reconciliation-dispute').map(item => item.textContent);
  expect(items[0]).toContain('disputeStatuses.needs_response');
  expect(items[0]).toContain('"reason":"fraudulent"');
  expect(items[1]).toContain('disputeStatuses.lost');
  expect(screen.getAllByRole('button', { name: /^markResolved/ })).toHaveLength(1);
  expect(screen.getByText('disputeOpen')).toBeTruthy();
});

it('shows the product name and names each decision button after its order or payment', async () => {
  const { default: Panel } = await import('@/components/admin/PaymentsReconciliationPanel');
  actions.getPaymentsNeedingReconciliation.mockResolvedValue({ success: true,
    data: [{ ...payment('named'), productName: 'Kurs SQL', orderNumber: 42, reason: 'price_changed' }, payment('gone')] });
  render(createElement(Panel));
  await act(async () => {});
  expect(screen.getByText('Kurs SQL')).toBeTruthy();
  expect(screen.queryByText('prod')).toBeNull();
  expect(screen.getByText('productDeleted')).toBeTruthy();
  const names = screen.getAllByRole('button').map(button => button.getAttribute('aria-label'));
  expect(names).toEqual(['markResolvedOrder {"number":42}', 'markResolvedPayment {"payment":"pi_gone"}']);
  for (const button of screen.getAllByRole('button')) expect(button.textContent).toBe('markResolved');
});

it('moves focus to the next payment after a decision, then to the list heading when none is left', async () => {
  const { default: Panel } = await import('@/components/admin/PaymentsReconciliationPanel');
  actions.getPaymentsNeedingReconciliation.mockResolvedValue({ success: true, data: [payment('a'), payment('b')] });
  actions.resolvePaymentReconciliation.mockResolvedValue({ success: true });
  render(createElement(Panel));
  await act(async () => {});
  await act(async () => { fireEvent.click(screen.getAllByRole('button')[0]); });
  expect(document.activeElement?.textContent).toBe('pi_b');
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  expect(document.activeElement?.tagName).toBe('SUMMARY');
  expect(document.activeElement?.textContent).toBe('allResolved');
});
