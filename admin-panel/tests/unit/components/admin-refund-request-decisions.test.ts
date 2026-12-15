// @vitest-environment happy-dom
/** The seller sees the outcome of every refund request decision (PL/EN).
 * @see src/app/[locale]/dashboard/refund-requests/page.tsx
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
import RefundRequestsPage from '@/app/[locale]/dashboard/refund-requests/page';

const pending = { id: 'request', transaction_id: 'order', user_id: 'buyer', customer_email: 'buyer@example.com', product_id: 'product',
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
  server.patch = () => new Response(JSON.stringify({ data: { id: 'request', status: 'approved', refunded_amount: 4700 } }), { status: 200 });
  const t = show(locale);
  fireEvent.click(await screen.findByRole('button', { name: t.approve }));
  fireEvent.click(screen.getByRole('button', { name: t.confirmApprove }));
  await waitFor(() => expect(toasts.success).toHaveBeenCalledWith(t.approvedToast.replace('{amount}', formatPrice(47, 'PLN', locale))));
  expect(toasts.error).not.toHaveBeenCalled();
});

it.each(['pl', 'en'] as const)('confirms a rejected request in %s', async locale => {
  server.patch = () => new Response(JSON.stringify({ data: { id: 'request', status: 'rejected' } }), { status: 200 });
  const t = show(locale);
  fireEvent.click(await screen.findByRole('button', { name: t.reject }));
  fireEvent.click(screen.getByRole('button', { name: t.confirmReject }));
  await waitFor(() => expect(toasts.success).toHaveBeenCalledWith(t.rejectedToast));
  expect(toasts.error).not.toHaveBeenCalled();
});

