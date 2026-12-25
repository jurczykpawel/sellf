// @vitest-environment happy-dom
/** Saved transfer settings are not editable before they arrive; an empty bank name shows no label. */
import { createElement } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const actions = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock('next-intl', () => ({ useLocale: () => 'pl', useTranslations: () => (key: string) => key }));
vi.mock('@/components/tutorials/TutorialTrigger', () => ({ default: () => null }));
vi.mock('@/lib/orders/bank-transfer-actions', () => ({ getBankTransferConfig: actions.get, saveBankTransferConfig: actions.save }));
import BankTransferSettings from '@/components/settings/BankTransferSettings';
import TransferInstructions from '@/components/checkout/TransferInstructions';
afterEach(cleanup);

const fields = () => [...screen.getAllByRole('textbox'), ...screen.getAllByRole('spinbutton'), ...screen.getAllByRole('checkbox')];
// happy-dom does not apply a disabled fieldset to :disabled of its fields.
const off = (field: Element) => !!field.closest('fieldset[disabled]');

it('keeps every field disabled until the saved values are loaded, also an older stricter-rule one', async () => {
  let answer!: (value: unknown) => void;
  actions.get.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  render(createElement(BankTransferSettings));
  expect(fields().every((field) => off(field))).toBe(true);
  answer({ success: true, data: { id: 1, bank_account_holder: '<b>Jan</b>' } });
  await waitFor(() => expect(fields().every((field) => !off(field))).toBe(true));
  expect((screen.getByLabelText(/^bank_account_holder/) as HTMLInputElement).value).toBe('<b>Jan</b>');
});

it('keeps the fields disabled and says so when loading fails', async () => {
  actions.get.mockResolvedValue({ success: false });
  render(createElement(BankTransferSettings));
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('error'));
  expect(fields().every((field) => off(field))).toBe(true);
});

it.each([['', 0], ['mBank', 1]])('shows the bank label only with a bank name (%j)', (bank, count) => {
  render(createElement(TransferInstructions, { transfer: { holder: 'Jan', account: '12', bank, title: 'Order 1' }, amount: 100, currency: 'PLN' }));
  expect(screen.queryAllByText('transfer_bank')).toHaveLength(count);
});
