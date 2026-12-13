// @vitest-environment happy-dom
/**
 * The payment details dialog reads all its sections with one server request (server actions of a
 * page run one after another, so one request per section made the dialog slow under load), and
 * reads them again after an action in the dialog changes the order, so the reservation shows its
 * current state.
 */
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PaymentTransactionsTable from '@/components/admin/PaymentTransactionsTable';
import type { PaymentTransaction } from '@/types/payment';

const m = vi.hoisted(() => ({ sections: vi.fn() }));
vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
vi.mock('@/lib/actions/payment', () => ({ processRefund: vi.fn() }));
vi.mock('@/lib/actions/payment-details', () => ({ getPaymentDetailSections: m.sections }));
vi.mock('@/components/admin/BankTransferSection', () => ({ default: ({ onRefresh }: { onRefresh: () => Promise<void> }) => createElement('button', { onClick: () => void onRefresh() }, 'accept-late') }));
vi.mock('@/components/admin/InvoiceSection', () => ({ default: () => null }));
vi.mock('@/components/admin/OrderDetailsSection', () => ({ default: () => null }));
afterEach(() => { cleanup(); m.sections.mockReset(); });

const event = (status: string) => ({ success: true, data: { quantity: 1, status, purchased_starts_at: null,
  session: { title: 'Workshop', starts_at: '2099-01-01T10:00:00Z', ends_at: null, timezone: 'Europe/Warsaw', venue: null, online_url: null },
  tier: { label: 'Early', price: 50, sort: 0 } } });
const sections = (status: string) => ({ success: true, data: { event: event(status), partners: { success: true, data: [] },
  license: { success: true, data: null }, attribution: { success: true, data: null } } });

it('reads every section with one request and again after an order action', async () => {
  m.sections.mockResolvedValueOnce(sections('released')).mockResolvedValueOnce(sections('confirmed'));
  const tx = { id: 'aaaaaaaa-0000-4000-8000-000000000001', product_id: 'p', amount: 5000, currency: 'PLN', status: 'cancelled', created_at: '2026-12-12', metadata: {} } as PaymentTransaction;
  render(createElement(PaymentTransactionsTable, { transactions: [tx], onRefreshData: async () => {} }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'details' })); });
  expect(m.sections).toHaveBeenCalledTimes(1);
  expect(screen.getByText('statuses.released')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'accept-late' })); });
  expect(m.sections).toHaveBeenCalledTimes(2);
  expect(screen.getByText('statuses.confirmed')).toBeTruthy();
});
