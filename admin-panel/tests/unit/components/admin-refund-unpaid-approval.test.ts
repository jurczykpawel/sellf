// @vitest-environment happy-dom
/** W365: when the server refuses to approve a refund for an unpaid order, the panel says why (PL/EN). */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));
import RefundRequestsPage from '@/app/[locale]/dashboard/refund-requests/page';

const pending = { id: 'request', transaction_id: 'order', user_id: 'buyer', customer_email: 'buyer@example.com', product_id: 'product',
  reason: null, status: 'pending', requested_amount: 4700, currency: 'PLN', admin_id: null, admin_response: null, processed_at: null,
  created_at: '2026-11-29T10:00:00Z', updated_at: '2026-11-29T10:00:00Z', product_name: 'Transfer course', purchase_date: '2026-11-29T09:00:00Z' };

beforeEach(() => {
  toastError.mockReset();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'PATCH'
    ? new Response(JSON.stringify({ error: { code: 'CONFLICT', message: "Cannot approve a refund for a payment with status 'awaiting_payment'.", details: { reason: ['payment_not_refundable'] } } }), { status: 409 })
    : new Response(JSON.stringify({ data: [pending] }), { status: 200 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(['pl', 'en'] as const)('explains a refused approval for an unpaid order in %s', async locale => {
  const messages = locale === 'pl' ? pl : en;
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(RefundRequestsPage)));
  fireEvent.click(await screen.findByRole('button', { name: messages.refundRequests.approve }));
  fireEvent.click(screen.getByRole('button', { name: messages.refundRequests.confirmApprove }));
  await waitFor(() => expect(toastError).toHaveBeenCalledWith(messages.refundRequests.paymentNotRefundableError));
  expect(toastError).not.toHaveBeenCalledWith(messages.refundRequests.processError);
});

it('opens the approval as a labelled modal dialog that takes and returns focus @J34', async () => {
  // REG rc.7: the "Approve & Refund" window had no dialog role and focus stayed under the overlay.
  render(createElement(NextIntlClientProvider, { locale: 'en', messages: en, timeZone: 'UTC' }, createElement(RefundRequestsPage)));
  const opener = await screen.findByRole('button', { name: en.refundRequests.approve });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole('dialog', { name: en.refundRequests.approveTitle });
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(opener));
});
