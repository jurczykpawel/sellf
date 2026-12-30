// @vitest-environment happy-dom
import { createElement } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ForeignSalesSettings from '@/components/settings/ForeignSalesSettings';
import { saveForeignSales } from '@/lib/fx/actions';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

vi.mock('@/lib/fx/actions', () => ({
  saveForeignSales: vi.fn(async () => ({ success: true })),
  getForeignSales: async () => ({
    success: true,
    data: {
      default_currency: 'PLN',
      foreign_sales_mode: 'convert',
      fx_margin_bps: 200,
      fx_rounding_enabled: true,
      currencies: [
        { currency: 'EUR', enabled: true },
        { currency: 'USD', enabled: false },
        { currency: 'GBP', enabled: true },
      ],
      countries: [{ country: 'DE', currency: 'EUR' }],
      rates: {
        EUR: { fx_rate_mid: 0.22531, fx_source: 'ecb', fx_rate_at: new Date().toISOString() },
        GBP: { fx_rate_mid: 0.2, fx_source: 'fixed', fx_rate_at: new Date().toISOString() },
      },
    },
  }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('shows prices and unavailable rates and saves a currency change', async () => {
  render(
    createElement(NextIntlClientProvider, {
      locale: 'en',
      messages: en,
      children: createElement(ForeignSalesSettings),
    }),
  );
  const eur = await screen.findByRole('checkbox', { name: /EUR.*Euro/ });
  expect(screen.getAllByRole('columnheader')).toHaveLength(4);
  expect(screen.getByRole('cell', { name: /Germany/ })).toBeTruthy();
  expect(screen.getByText(/22.99/)).toBeTruthy();
  fireEvent.click(eur);
  expect(screen.getByText(/Rate unavailable/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(saveForeignSales).toHaveBeenCalledWith(
      expect.objectContaining({ currencies: [{ currency: 'EUR', enabled: false }] }),
    ),
  );
});

it('allows switching off after entering an invalid margin', async () => {
  render(
    createElement(NextIntlClientProvider, {
      locale: 'en',
      messages: en,
      children: createElement(ForeignSalesSettings),
    }),
  );
  fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '11' } });
  expect(screen.getByText(/Enter 0–10%/)).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: /Off/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(saveForeignSales).toHaveBeenCalledWith(
      expect.objectContaining({ foreign_sales_mode: 'off', fx_margin_bps: 200 }),
    ),
  );
});

it.each([
  ['en', en, 'Fixed rate'],
  ['pl', pl, 'Stały kurs'],
])('names a fixed rate in %s and keeps the provider code', async (locale, messages, label) => {
  render(
    createElement(NextIntlClientProvider, {
      locale,
      messages: messages as typeof en,
      children: createElement(ForeignSalesSettings),
    }),
  );
  expect(await screen.findByText(new RegExp(`^${label} · `))).toBeTruthy();
  expect(screen.getByText(/^ECB · /)).toBeTruthy();
  expect(screen.queryByText(/FIXED/)).toBeNull();
});
