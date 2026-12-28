// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ManagedCheckout from '@/app/[locale]/checkout/[slug]/components/ManagedCheckout';
import ProductShowcase from '@/app/[locale]/checkout/[slug]/components/ProductShowcase';
import { SALE_UNITS_CODE } from '@/lib/checkout/sale-units';
import type { Product } from '@/types';

vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
vi.mock('@stripe/react-stripe-js', () => ({ EmbeddedCheckout: () => null, EmbeddedCheckoutProvider: () => null }));
vi.mock('@/components/OmnibusPrice', () => ({ default: () => createElement('div', { 'data-testid': 'omnibus' }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([[SALE_UNITS_CODE, 'proceed', null], ['anything_else', 'retry', 'failed']])(
  'a 409 with code %s leaves the button "%s"', async (code, button, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code, left: 0 }), { status: 409 })));
    const onRefused = vi.fn();
    render(createElement(ManagedCheckout, { productId: 'p', slug: 's', userId: null, stripe: Promise.resolve(null), disabled: false,
      askEmail: false, email: '', onEmailChange: vi.fn(), askTerms: false, termsAccepted: false, onTermsChange: vi.fn(),
      validate: () => true, buildBody: async () => ({}), onRefused, onFreeAccess: vi.fn(), onOrder: vi.fn() }));
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(onRefused).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button').textContent).toBe(button));
    expect(screen.queryByRole('alert')?.textContent ?? null).toBe(message);
  });

it.each([[true, 0], [false, 1]])('sale units gone=%s shows the lowest-price row %i times', (saleSoldOut, rows) => {
  const product = { id: 'p', name: 'P', icon: '', price: 100, currency: 'PLN', sale_price: saleSoldOut ? null : 50 } as unknown as Product;
  render(createElement(ProductShowcase, { product, saleSoldOut }));
  expect(screen.queryAllByTestId('omnibus')).toHaveLength(rows);
});
