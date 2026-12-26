// @vitest-environment happy-dom
/** The seller sees the outcome of every refund request decision (PL/EN), and a dialog left open on a
 * request someone else decided meanwhile cannot act on it.
 * @see src/components/RefundRequestsPageContent.tsx
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatPrice } from '@/lib/constants';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));
import RefundRequestsPage from '@/components/RefundRequestsPageContent';

const pending = { id: crypto.randomUUID(), transaction_id: 'order', user_id: 'buyer', customer_email: 'buyer@example.com', product_id: 'product',
  reason: null, status: 'pending', requested_amount: 4700, currency: 'PLN', admin_id: null, admin_response: null, processed_at: null,
  created_at: '2026-11-29T10:00:00Z', updated_at: '2026-11-29T10:00:00Z', product_name: 'Card course', purchase_date: '2026-11-29T09:00:00Z',
  refundable_amount: 4700, approval_amount: 4700, refund_method: 'stripe', payment_status: 'completed' };

const server = { list: [pending] as Array<typeof pending>, patch: null as null | (() => Response), bodies: [] as Record<string, unknown>[] };

beforeEach(() => {
  toasts.error.mockReset(); toasts.success.mockReset();
  server.list = [pending]; server.patch = null; server.bodies = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      server.bodies.push(JSON.parse(String(init.body)));
      return server.patch!();
    }
    return new Response(JSON.stringify({ data: server.list }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (locale: 'pl' | 'en') => {
  const messages = locale === 'pl' ? pl : en;
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(RefundRequestsPage)));
  return messages.refundRequests;
};

it.each(['pl', 'en'] as const)('confirms an approved request with the refunded amount in %s', async locale => {
  server.patch = () => new Response(JSON.stringify({ data: { id: pending.id, status: 'approved', refunded_amount: 4700 } }), { status: 200 });
  const t = show(locale);
  fireEvent.click(await screen.findByRole('button', { name: t.approve }));
  fireEvent.click(screen.getByRole('button', { name: t.confirmApprove }));
  await waitFor(() => expect(toasts.success).toHaveBeenCalledWith(t.approvedToast.replace('{amount}', formatPrice(47, 'PLN', locale))));
  expect(toasts.error).not.toHaveBeenCalled();
});

it.each(['pl', 'en'] as const)('confirms a rejected request in %s', async locale => {
  server.patch = () => new Response(JSON.stringify({ data: { id: pending.id, status: 'rejected' } }), { status: 200 });
  const t = show(locale);
  fireEvent.click(await screen.findByRole('button', { name: t.reject }));
  fireEvent.click(screen.getByRole('button', { name: t.confirmReject }));
  await waitFor(() => expect(toasts.success).toHaveBeenCalledWith(t.rejectedToast));
  expect(toasts.error).not.toHaveBeenCalled();
});

it.each(['pl', 'en'] as const)('a dialog opened on a pending request that another admin rejected says so and stops in %s', async locale => {
  server.patch = () => {
    server.list = [{ ...pending, status: 'rejected' }];
    return new Response(JSON.stringify({ error: { code: 'CONFLICT', message: "The refund request is now 'rejected'.", details: { reason: ['request_not_open'] } } }), { status: 409 });
  };
  const t = show(locale);
  fireEvent.click(await screen.findByRole('button', { name: t.approve }));
  const confirm = screen.getByRole('button', { name: t.confirmApprove });
  fireEvent.click(confirm);
  expect(await screen.findByText(t.requestAlreadyDecided.replace('{status}', t.rejected))).toBeTruthy();
  // The dialog sent the status it showed, so the server could refuse the stale decision.
  expect(server.bodies[0]).toMatchObject({ action: 'approve', expected_status: 'pending' });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  expect(toasts.success).not.toHaveBeenCalled();
  expect(toasts.error).not.toHaveBeenCalled();
});

it('a rejection from a dialog whose request was approved meanwhile shows the new status', async () => {
  server.patch = () => {
    server.list = [{ ...pending, status: 'approved' }];
    return new Response(JSON.stringify({ error: { code: 'CONFLICT', message: "The refund request is now 'approved'.", details: { reason: ['request_not_open'] } } }), { status: 409 });
  };
  const t = show('pl');
  fireEvent.click(await screen.findByRole('button', { name: t.reject }));
  fireEvent.click(screen.getByRole('button', { name: t.confirmReject }));
  expect(await screen.findByText(t.requestAlreadyDecided.replace('{status}', t.approved))).toBeTruthy();
  expect(server.bodies[0]).toMatchObject({ action: 'reject', expected_status: 'pending' });
  expect(toasts.success).not.toHaveBeenCalled();
});

it.each(['pl', 'en'] as const)('a refund still being processed is named, not reported as a failure in %s (W429-19)', async locale => {
  server.patch = () => {
    server.list = [{ ...pending, status: 'approved' }];
    return new Response(JSON.stringify({ error: { code: 'CONFLICT', message: 'The same refund is still in progress.', details: { reason: ['request_in_progress'] } } }), { status: 409 });
  };
  const t = show(locale);
  fireEvent.click(await screen.findByRole('button', { name: t.approve }));
  const confirm = screen.getByRole('button', { name: t.confirmApprove });
  fireEvent.click(confirm);
  expect(await screen.findByText(t.refundInProgress)).toBeTruthy();
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  expect(toasts.error).not.toHaveBeenCalled();
  expect(toasts.success).not.toHaveBeenCalled();
});

it.each(['escape', 'elsewhere', 'approved', 'filtered'])('returns focus after %s', async mode => {
  server.patch = () => {
    server.list = mode === 'filtered' ? [] : [{ ...pending, status: 'approved' }];
    return mode === 'elsewhere'
      ? Response.json({ error: { details: { reason: ['request_not_open'] } } }, { status: 409 })
      : Response.json({ data: server.list[0] });
  };
  const t = show('en');
  const opener = await screen.findByRole('button', { name: t.approve });
  opener.focus();
  fireEvent.click(opener);
  const confirm = screen.getByRole('button', { name: t.confirmApprove });
  confirm.focus();
  if (mode !== 'escape') {
    fireEvent.click(confirm);
    if (mode === 'elsewhere') await screen.findByText(t.requestAlreadyDecided.replace('{status}', t.approved));
    else await waitFor(() => expect(toasts.success).toHaveBeenCalled());
  }
  if (mode === 'escape' || mode === 'elsewhere') fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => {
    const target = mode === 'escape' ? opener : mode === 'filtered' ? screen.getByRole('heading', { level: 1 })
      : screen.getByText(pending.product_name).closest('tr');
    expect(document.activeElement === target).toBe(true);
  });
});
