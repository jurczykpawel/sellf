// @vitest-environment happy-dom
/** A payout names its partner with e-mail and code, on the list and on the screen that confirms it. */
import React, { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const member = { id: 'aaaaaaaa-0000-4000-a000-000000000001', display_name: 'Anna', code: 'anna-b', status: 'approved', email: 'anna.b@example.com' };
vi.mock('@/lib/affiliates/payouts/reads', () => ({
  getPayoutChoices: async () => ({ success: true, data: { programConfigured: true, members: [member], currencies: ['PLN'], payouts: [], commissions: [] } }),
  previewPayout: async () => ({ success: true, data: { available: true, payable_minor: '100', earnings_minor: '100', debt_offset_minor: '0', held_minor: '0' } }),
}));
vi.mock('@/lib/affiliates/payouts/actions', () => ({ reservePayout: vi.fn(), markPayoutPaid: vi.fn(), cancelPayout: vi.fn(), adjustCommission: vi.fn() }));
import PayoutPanel from '@/components/affiliates/payouts/PayoutPanel';
beforeEach(() => { vi.stubGlobal('React', React); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows e-mail and code in the picker and above the amount', async () => {
  render(createElement(PayoutPanel, { locale: 'en', download: () => {} }));
  expect(await screen.findByText('anna.b@example.com · anna-b')).toBeTruthy();
  fireEvent.focus(screen.getByRole('combobox', { name: 'Partner' }));
  expect(within(screen.getByRole('listbox')).getByRole('option').textContent).toBe('Anna · anna.b@example.com · anna-b');
});
