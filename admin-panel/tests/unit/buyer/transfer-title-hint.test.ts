// @vitest-environment happy-dom
/** The transfer title is data for the bank, saved with the order in the seller's wording (often Polish);
 * the instructions say to copy it exactly, in the page language, instead of translating it.
 * @see src/components/checkout/TransferInstructions.tsx
 */
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import TransferInstructions from '@/components/checkout/TransferInstructions';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

afterEach(cleanup);
const transfer = { holder: 'Example Workshops', account: 'PL61109010140000071219812874', bank: 'Example Bank', title: 'Zamówienie 1684' };

it.each([['en', en], ['pl', pl]] as const)('keeps the saved title and tells the buyer to copy it exactly (%s)', (locale, messages) => {
  render(createElement(NextIntlClientProvider, { locale, messages, timeZone: 'UTC' },
    createElement(TransferInstructions, { transfer, amount: 4900, currency: 'PLN', dueAt: null })));
  const title = screen.getByText('Zamówienie 1684');
  expect(messages.bankTransfer.transfer_title_hint).toBeTruthy();
  expect(title.parentElement!.textContent).toContain(messages.bankTransfer.transfer_title_hint);
  expect(document.querySelectorAll('dl > div > :not(dt, dd)')).toHaveLength(0);
  expect(screen.getByText(messages.bankTransfer.transfer_title)).toBeTruthy();
});
