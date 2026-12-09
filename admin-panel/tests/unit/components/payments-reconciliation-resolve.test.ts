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
  useTranslations: () => (key: string) => key,
  useFormatter: () => ({ dateTime: () => 'date', number: () => 'amount' }),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const payment = (id: string) => ({ id, paymentId: `pi_${id}`, sessionId: null, productId: 'prod', amount: 1000, currency: 'PLN',
  customerEmail: `${id}@example.com`, reason: 'product_deleted', orderNumber: null, recordedAt: '2026-12-01T10:00:00Z' });

it('removes a payment the admin marked as decided and keeps it when that fails', async () => {
  const { default: Panel } = await import('@/components/admin/PaymentsReconciliationPanel');
  actions.getPaymentsNeedingReconciliation.mockResolvedValue({ success: true, data: [payment('a'), payment('b')] });
  actions.resolvePaymentReconciliation.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false, error: 'x' });
  render(createElement(Panel));
  await act(async () => {});
  const buttons = screen.getAllByRole('button', { name: 'markResolved' });
  expect(buttons).toHaveLength(2);
  await act(async () => { fireEvent.click(buttons[0]); });
  expect(actions.resolvePaymentReconciliation).toHaveBeenCalledWith('a');
  expect(screen.queryByText('a@example.com')).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'markResolved' })); });
  expect(screen.getByText('b@example.com')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('resolveFailed');
});
