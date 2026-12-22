// @vitest-environment happy-dom
/**
 * Cancelling an order after signing out in another tab names the lost session and offers sign-in,
 * not "Operation failed. Check the amount…" (W368, E3-B6).
 * @see src/components/admin/BankTransferSection.tsx
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('@/lib/orders/bank-transfer-actions', () => ({ retryOrderNotice: vi.fn() }));
vi.mock('@/lib/orders/bank-transfer-client', () => ({ decideBankTransfer: h.update }));
vi.mock('@/components/tutorials/TutorialHelpButton', () => ({ default: () => null }));
vi.mock('@/components/tutorials/TutorialTrigger', () => ({ default: () => null }));
vi.mock('@/components/checkout/TransferInstructions', () => ({ default: () => null }));
import BankTransferSection from '@/components/admin/BankTransferSection';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { PaymentTransaction } from '@/types/payment';
afterEach(() => { cleanup(); h.update.mockReset(); });

const tx = { id: '10000000-0000-4000-8000-000000000001', payment_provider: 'bank_transfer', status: 'awaiting_payment', amount: 12300,
  currency: 'PLN', created_at: '2026-11-03T10:00:00Z', transfer_details: null } as unknown as PaymentTransaction;

it.each([['en', en], ['pl', pl]] as const)('a cancel refused for a lost session says so and links to sign-in (%s)', async (locale, messages) => {
  // The API client announces the lost session (once) before the decision resolves. @see lib/api/client.ts request()
  h.update.mockImplementation(async () => { window.dispatchEvent(new Event('sellf:session-expired')); return { success: false, errorCode: 'UNAUTHORIZED' }; });
  const expired = vi.fn();
  window.addEventListener('sellf:session-expired', expired);
  const onRefresh = vi.fn();
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' }, createElement(BankTransferSection, { transaction: tx, onRefresh })));
  fireEvent.change(screen.getByLabelText(messages.bankTransfer.reason), { target: { value: 'Duplicate order' } });
  fireEvent.click(screen.getByRole('button', { name: messages.bankTransfer.cancel }));
  expect(await screen.findByText(messages.navigation.sessionExpired)).toBeTruthy();
  expect(screen.queryByText(messages.bankTransfer.operationError)).toBeNull();
  expect(screen.getByRole('link', { name: messages.navigation.login }).getAttribute('href')).toMatch(new RegExp(`^/${locale}/login\\?redirect_to=`));
  expect(expired).toHaveBeenCalledTimes(1);
  expect(onRefresh).not.toHaveBeenCalled();
  window.removeEventListener('sellf:session-expired', expired);
});
