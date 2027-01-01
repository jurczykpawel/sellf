// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ManagedCheckout from '@/app/[locale]/checkout/[slug]/components/ManagedCheckout';
import ProductShowcase from '@/app/[locale]/checkout/[slug]/components/ProductShowcase';
import { CHECKOUT_EXPIRED } from '@/lib/checkout/request-error';
import { SALE_UNITS_CODE } from '@/lib/checkout/sale-units';
import type { Product } from '@/types';

vi.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
vi.mock('@stripe/react-stripe-js', () => ({ EmbeddedCheckout: () => null, EmbeddedCheckoutProvider: () => null }));
vi.mock('@/components/OmnibusPrice', () => ({ default: () => createElement('div', { 'data-testid': 'omnibus' }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('asks a managed guest for the order email before opening Stripe without a code', () => {
  const buildBody = vi.fn();
  render(createElement(ManagedCheckout, { productId: 'p', slug: 's', userId: null, stripe: Promise.resolve(null), disabled: false,
    email: '', onEmailChange: vi.fn(), askTerms: false, termsAccepted: false, onTermsChange: vi.fn(),
    validate: () => true, buildBody, onRefused: vi.fn(), onFreeAccess: vi.fn(), onOrder: vi.fn() }));
  const input = screen.getByRole('textbox');
  fireEvent.click(screen.getByRole('button'));
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(buildBody).not.toHaveBeenCalled();
});

it.each([[SALE_UNITS_CODE, 'proceed', null], [CHECKOUT_EXPIRED.code, 'retry', 'sessionExpired'],
  ['anything_else', 'retry', 'failed']])(
  'a 409 with code %s leaves the button "%s"', async (code, button, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code, left: 0 }), { status: 409 })));
    const onRefused = vi.fn();
    render(createElement(ManagedCheckout, { productId: 'p', slug: 's', userId: null, stripe: Promise.resolve(null), disabled: false,
      email: 'guest@example.com', onEmailChange: vi.fn(), askTerms: false, termsAccepted: false, onTermsChange: vi.fn(),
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

it.each(['open', 'back', 'cleared', 'refused'])('checks the saved managed payment on %s', async action => {
  const slug = crypto.randomUUID();
  const key = 'sellf:managed-session:' + slug;
  const pair = { clientSecret: 'cs_test_first_secret_value', bindingToken: 'binding', userId: null };
  const onPaymentCheck = vi.fn();
  const pending = { code: 'CHECKOUT_PAYMENT_PENDING' };
  const post = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return Response.json(pending, { status: action === 'refused' || body.bindingToken !== pair.bindingToken ? 403 : 409 });
  });
  if (action === 'open') window.localStorage.setItem(key, JSON.stringify(pair));
  else post.mockResolvedValueOnce(Response.json(pair));
  vi.stubGlobal('fetch', post);
  try {
    render(createElement(ManagedCheckout, { productId: crypto.randomUUID(), slug, userId: null, stripe: Promise.resolve(null), disabled: false,
      email: 'guest@example.com', onEmailChange: vi.fn(), askTerms: false, termsAccepted: false, onTermsChange: vi.fn(),
      validate: () => true, buildBody: async () => ({}), onPaymentCheck, onRefused: vi.fn(), onFreeAccess: vi.fn(), onOrder: vi.fn() }));
    fireEvent.click(screen.getByRole('button'));
    if (action !== 'open') {
      const back = await screen.findByRole('button', { name: /back/ });
      if (action === 'cleared') window.localStorage.removeItem(key);
      fireEvent.click(back);
      expect(JSON.parse(String(post.mock.calls[1][1].body))).toMatchObject({
        clientSecret: pair.clientSecret, bindingToken: pair.bindingToken, cancelAction: true, expireOnly: true,
      });
    }
    if (action === 'refused') {
      await waitFor(() => expect(window.localStorage.getItem(key)).toBeNull());
      expect(screen.queryByTestId('managed-payment')).toBeNull();
      return;
    }
    await waitFor(() => expect(onPaymentCheck).toHaveBeenCalledWith({ ...pair, ...pending }));
    expect(window.localStorage.getItem(key)).toBe(action === 'cleared' ? null : JSON.stringify(pair));
  } finally { window.localStorage.removeItem(key); }
});
