// @vitest-environment happy-dom
/**
 * B10 (W146): "Mark as paid" names a wrong receipt date (before the order / in the future)
 * and never leaves an old error on screen after a successful attempt.
 * @see src/components/admin/BankTransferSection.tsx
 * @see supabase/tests/transfer-paid-at-window.sql
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('@/lib/orders/bank-transfer-actions', () => ({ retryOrderNotice: vi.fn() }));
vi.mock('@/lib/orders/bank-transfer-client', () => ({ decideBankTransfer: h.update }));
vi.mock('@/components/tutorials/TutorialHelpButton', () => ({ default: () => null }));
vi.mock('@/components/tutorials/TutorialTrigger', () => ({ default: () => null }));
import BankTransferSection from '@/components/admin/BankTransferSection';
import { operateTransfer } from '@/lib/orders/bank-transfer-admin';
import pl from '@/messages/pl.json';
import type { PaymentTransaction } from '@/types/payment';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
afterEach(() => { cleanup(); h.update.mockReset(); });

const tx = { id: '10000000-0000-4000-8000-000000000001', payment_provider: 'bank_transfer', status: 'awaiting_payment', amount: 12300, currency: 'PLN',
  created_at: '2026-11-03T10:00:00Z', transfer_details: null } as unknown as PaymentTransaction;
const msg = (pl as unknown as { bankTransfer: Record<string, string> }).bankTransfer;

function setup() {
  const onRefresh = vi.fn();
  const view = render(createElement(NextIntlClientProvider, { locale: 'pl', messages: pl, timeZone: 'UTC' }, createElement(BankTransferSection, { transaction: tx, onRefresh })));
  const date = view.container.querySelector('input[type="date"]') as HTMLInputElement;
  const submit = () => fireEvent.submit(date.closest('form')!);
  return { date, submit, onRefresh, view };
}

it('refuses a receipt date before the order day with its own message, without calling the server', async () => {
  const { date, submit } = setup();
  expect(date.min).toBe('2026-11-03');
  fireEvent.change(date, { target: { value: '2020-01-01' } });
  submit();
  expect(await screen.findByText(msg.paidAtBeforeOrder)).toBeTruthy();
  expect(h.update).not.toHaveBeenCalled();
});

it('clears an earlier error once the next attempt succeeds', async () => {
  h.update.mockResolvedValueOnce({ success: false, code: 'paid_at_future' }).mockResolvedValueOnce({ success: true });
  const { date, submit, onRefresh } = setup();
  fireEvent.change(date, { target: { value: '2026-11-03' } });
  submit();
  expect(await screen.findByText(msg.paidAtFuture)).toBeTruthy();
  submit();
  await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  expect(screen.queryByText(msg.paidAtFuture)).toBeNull();
  expect(screen.queryByText(msg.operationError)).toBeNull();
});

it('passes the database refusal code through the shared operation (API v1 too)', async () => {
  const db = { rpc: vi.fn(async () => ({ data: { success: false, error: 'paid_at_before_order' }, error: null })) } as unknown as SupabaseClient<Database>;
  const result = await operateTransfer(db, 'actor', tx.id, { action: 'mark-paid', amount: 12300, paidAt: '2020-01-01T00:00:00Z' });
  expect(result).toMatchObject({ success: false, code: 'paid_at_before_order' });
  expect(result.error).toMatch(/order/i);
});

it('has both messages in Polish and English', async () => {
  const en = (await import('@/messages/en.json')).default as unknown as { bankTransfer: Record<string, string> };
  for (const key of ['paidAtBeforeOrder', 'paidAtFuture']) { expect(msg[key]).toBeTruthy(); expect(en.bankTransfer[key]).toBeTruthy(); }
});

// ===== W393a: all field problems at once, named refusals =====

it('names a missing receipt date in the app, together with a wrong amount, without the browser bubble', async () => {
  const { date, submit, view } = setup();
  expect((date.closest('form') as HTMLFormElement).noValidate).toBe(true);
  const amount = view.container.querySelector('input[type="number"]') as HTMLInputElement;
  fireEvent.change(amount, { target: { value: '1' } });
  submit();
  expect(await screen.findByText(msg.amountMismatch)).toBeTruthy();
  expect(screen.getByText(msg.paidAtRequired)).toBeTruthy();
  expect(date.getAttribute('aria-invalid')).toBe('true');
  expect(h.update).not.toHaveBeenCalled();
});

it('names a missing receipt date when the amount is right', async () => {
  const { submit } = setup();
  submit();
  expect(await screen.findByText(msg.paidAtRequired)).toBeTruthy();
  expect(screen.queryByText(msg.operationError)).toBeNull();
  expect(h.update).not.toHaveBeenCalled();
});

it('shows a refused amount at the amount field and a closed order as its own state', async () => {
  h.update.mockResolvedValueOnce({ success: false, code: 'amount_mismatch' }).mockResolvedValueOnce({ success: false, code: 'order_not_awaiting_payment' });
  const { date, submit } = setup();
  fireEvent.change(date, { target: { value: '2026-11-03' } });
  submit();
  expect(await screen.findByText(msg.amountMismatch)).toBeTruthy();
  submit();
  expect(await screen.findByText(msg.notAwaitingPayment)).toBeTruthy();
  expect(screen.queryByText(msg.operationError)).toBeNull();
});

it('names an amount refusal by its own code and message through the shared operation', async () => {
  const refusal = (error: string) => ({ rpc: vi.fn(async () => ({ data: { success: false, error }, error: null })) } as unknown as SupabaseClient<Database>);
  const mismatch = await operateTransfer(refusal('amount_mismatch'), 'actor', tx.id, { action: 'mark-paid', amount: 1, paidAt: '2026-11-03T00:00:00Z', acceptCancelled: true, reason: 'late' });
  expect(mismatch).toMatchObject({ success: false, code: 'amount_mismatch' });
  expect(mismatch.error).toMatch(/amount/i);
  expect(mismatch.error).not.toMatch(/awaiting payment/i);
  const closed = await operateTransfer(refusal('order_not_awaiting_payment'), 'actor', tx.id, { action: 'mark-paid', amount: 12300, paidAt: '2026-11-03T00:00:00Z' });
  expect(closed).toMatchObject({ success: false, code: 'order_not_awaiting_payment' });
  expect(closed.error).not.toMatch(/amount/i);
});

it('says the late transfer preview is loading instead of an empty box', async () => {
  const cancelled = { ...tx, status: 'cancelled', invoice: null } as unknown as PaymentTransaction;
  render(createElement(NextIntlClientProvider, { locale: 'pl', messages: pl, timeZone: 'UTC' }, createElement(BankTransferSection, { transaction: cancelled, onRefresh: vi.fn() })));
  const preview = screen.getByRole('region', { name: msg.latePreview });
  expect(preview.textContent).toContain(msg.latePreviewLoading);
});

// ===== W424: a wrong receipt date is named at the date field, not under the Cancel button =====

const describedError = (date: HTMLInputElement) => document.getElementById(date.getAttribute('aria-describedby') ?? '')?.textContent;

it('shows a receipt date before the order day at the date field', async () => {
  const { date, submit } = setup();
  fireEvent.change(date, { target: { value: '2020-01-01' } });
  submit();
  await screen.findByText(msg.paidAtBeforeOrder);
  expect(date.getAttribute('aria-invalid')).toBe('true');
  expect(describedError(date)).toBe(msg.paidAtBeforeOrder);
});

it('shows a receipt date the server refuses as future at the date field', async () => {
  h.update.mockResolvedValueOnce({ success: false, code: 'paid_at_future' });
  const { date, submit } = setup();
  fireEvent.change(date, { target: { value: '2026-11-03' } });
  submit();
  await screen.findByText(msg.paidAtFuture);
  expect(date.getAttribute('aria-invalid')).toBe('true');
  expect(describedError(date)).toBe(msg.paidAtFuture);
  fireEvent.change(date, { target: { value: '2026-11-04' } });
  expect(date.getAttribute('aria-invalid')).toBe('false');
  expect(screen.queryByText(msg.paidAtFuture)).toBeNull();
});

it.each(['pl', 'en'] as const)('says at the cancellation reason that the buyer gets it in the cancellation e-mail (%s)', async locale => {
  const messages = locale === 'pl' ? pl : (await import('@/messages/en.json')).default;
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(BankTransferSection, { transaction: tx, onRefresh: vi.fn() })));
  const texts = (messages as unknown as { bankTransfer: Record<string, string> }).bankTransfer;
  const reason = screen.getByLabelText(texts.reason) as HTMLInputElement;
  expect(texts.reasonMailHint).toBeTruthy();
  expect(document.getElementById(reason.getAttribute('aria-describedby') ?? '')?.textContent).toBe(texts.reasonMailHint);
});
