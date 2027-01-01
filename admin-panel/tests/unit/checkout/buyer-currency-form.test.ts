// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PaidProductForm from '@/app/[locale]/checkout/[slug]/components/PaidProductForm';
import pl from '@/messages/pl.json';

const tax = vi.hoisted(() => ({ publish: undefined as ((quote: { amount: number; tax: number }) => void) | undefined }));
const track = vi.hoisted(() => vi.fn());
const bumps = vi.hoisted(() => [{ bump_id: 'b', bump_product_id: 'extra', bump_product_name: 'Szablony', bump_title: 'Szablony', bump_price: 30, original_price: 30, bump_currency: 'PLN' }]);
const state = vi.hoisted(() => ({ ready: true, verifying: false, coupon: null as null | { code: string; discount_type: string; discount_value: number }, mounts: 0, updates: 0, process: null as null | ((value: boolean) => void), deadline: undefined as number | undefined, delayRefresh: false, finishRefresh: null as null | (() => void), confirm: null as null | ((value: boolean) => void), restart: null as null | (() => Promise<void>) }));
const params = new URLSearchParams('email=buyer@example.com');
vi.mock('next/navigation', () => ({ useSearchParams: () => params, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, isAdmin: false, loading: false }) }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ stripePublishableKey: 'pk_test_fixture' }) }));
vi.mock('@/components/providers/theme-provider', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
vi.mock('@/lib/stripe/client', () => ({ getStripeClient: () => 'stripe' }));
vi.mock('@/hooks/useOrderBumps', () => ({ useOrderBumps: () => ({ orderBumps: bumps }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track }) }));
vi.mock('@/hooks/useCartTracking', () => ({ useCartTracking: () => {} }));
vi.mock('@/hooks/useOto', () => ({ useOto: () => ({}) }));
vi.mock('@/hooks/useFreeAccess', () => ({ useFreeAccess: () => ({}) }));
vi.mock('@/hooks/useCheckoutRedirect', () => ({ useCheckoutRedirect: () => ({}) }));
vi.mock('@/hooks/useInvoiceData', () => ({ useInvoiceData: () => ({ fullName: 'Buyer' }) }));
vi.mock('@/hooks/useCoupon', () => ({ useCoupon: () => ({ appliedCoupon: state.coupon, isVerifyingCoupon: state.verifying, showCouponInput: false }) }));
vi.mock('@/lib/orders/transfer-public', () => ({ getTransferAvailability: async () => ({ enabled: true, dueDays: 14, reservationHours: null }) }));
vi.mock('@/components/checkout/BankTransferForm', () => ({ default: ({ product }: { product: { price: number; currency: string } }) => React.createElement('p', null, `Przelew ${product.price} ${product.currency}`) }));
vi.mock('@/components/OmnibusPrice', () => ({ default: () => null }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({ CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => {
  React.useEffect(() => { state.mounts++; }, []); return children;
} }));
vi.mock('@/app/[locale]/checkout/[slug]/components/CustomPaymentForm', () => { const Form = ({ pricing, product, quantityInvalid, onTaxQuote, onRegisterServerUpdate }: { onTaxQuote: typeof tax.publish; onRegisterServerUpdate(run: (update: () => Promise<unknown>) => Promise<void>): void; pricing: { totalPayable: number }; product: { currency: string }; quantityInvalid: boolean }) => {
  React.useEffect(() => { tax.publish = onTaxQuote; return () => { tax.publish = undefined; }; }, [onTaxQuote]);
  React.useEffect(() => { onRegisterServerUpdate(async update => { await update(); }); }, [onRegisterServerUpdate]);
  return React.createElement('button', { disabled: quantityInvalid }, `Zapłać ${pricing.totalPayable} ${product.currency}`);
}; return { default: Form }; });
const at = '2026-12-18T15:00:00Z';
const eur = { base: 'PLN', currency: 'EUR', reason: 'country', country: 'DE', currencies: [{ currency: 'EUR', rate: 0.2298162, rounding: true, rateAt: at }] };
const product = { id: 'product', slug: 'product', name: 'Kurs', description: '', price: 119.99, sale_price: 99.99, currency: 'PLN', is_active: true };
let offer: () => Promise<Response>;
let session: (body: Record<string, unknown>) => Response | Promise<Response>;
let calls: Array<Record<string, unknown>>;
let offers = 0;
const amounts: Record<string, object> = { EUR: { amount: 2299, fxRate: 0.2298162, fxRateAt: at, fxRounding: true }, PLN: { amount: 9999 } };
const opened = (body: Record<string, unknown>, extra: object = {}) => {
  const id = `cs_test_${calls.length}`; const currency = String(body.currency ?? 'PLN');
  const custom = typeof body.customAmount === 'number' ? Math.round(body.customAmount * 100) : null;
  const listAmount = custom ?? (currency === 'EUR' ? 2299 : 9999);
  return Response.json({ clientSecret: `${id}_secret_x`, checkoutSessionId: id, bindingToken: id, currency, discount: 0, minimumApplied: false,
    items: [{ productId: 'product', listAmount, amount: listAmount }], ...amounts[currency],
    ...(custom ? { amount: custom } : {}), ...extra });
};
beforeEach(() => {
  calls = []; offers = 0; track.mockClear(); document.cookie = 'sellf_currency=; max-age=0; path=/';
  offer = async () => Response.json(eur); session = body => opened(body);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/currency')) { offers++; return offer(); }
    const body = JSON.parse(init!.body as string); if (body.expireOnly) return Response.json({}); calls.push(body); return session(body);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); state.coupon = null; params.delete('amount'); });
const show = (fields: object = {}, buyerCurrency = true, taxMode?: 'stripe_tax') => render(React.createElement(NextIntlClientProvider, { locale: 'pl', messages: pl, timeZone: 'UTC' },
  React.createElement(PaidProductForm, { product: { ...product, ...fields }, collectTermsOfService: false, buyerCurrency, taxMode } as unknown as React.ComponentProps<typeof PaidProductForm>)));
const text = () => document.body.textContent!.replace(/\u00a0/g, ' ');
const pay = (label: string) => waitFor(() => expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(false));

it('waits for the currency, then shows and requests it once', async () => {
  let answer!: (value: Response) => void; offer = () => new Promise(resolve => { answer = resolve; });
  show();
  await act(async () => { await Promise.resolve(); });
  expect(calls).toEqual([]); expect(track).not.toHaveBeenCalled(); expect(text()).not.toMatch(/\d zł/);
  await act(async () => answer(Response.json(eur)));
  await pay('Zapłać 22.99 EUR');
  expect(calls).toHaveLength(1); expect(calls[0]).toMatchObject({ currency: 'EUR' });
  expect(text()).toContain('22,99 €'); expect(text()).toContain('27,99 €'); expect(text()).toContain('Równowartość 99,99 zł');
  expect(text()).toContain('Pokazujemy ceny w euro, bo wygląda na to, że kupujesz z Niemiec. Możesz zapłacić w złotych');
  expect(text()).toContain('1 zł = 0,22982 €'); expect(text()).toContain('Zapłać w złotych (99,99 zł)');
  expect(document.cookie).not.toContain('sellf_currency');
  for (const name of ['view_item', 'begin_checkout']) expect(track).toHaveBeenCalledWith(name, expect.objectContaining({ value: 22.99, currency: 'EUR' }));
});
it('keeps the add-on after a switch and saves the clicked choice', async () => {
  show(); await pay('Zapłać 22.99 EUR');
  amounts.EUR = { ...amounts.EUR, amount: 2999 };
  fireEvent.click(screen.getByRole('button', { name: /Szablony/ })); await pay('Zapłać 29.99 EUR');
  amounts.EUR = { ...amounts.EUR, amount: 2299 };
  session = body => opened(body, { amount: 12999, items: [
    { productId: 'product', listAmount: 9999, amount: 9999 }, { productId: 'extra', listAmount: 3000, amount: 3000 },
  ] });
  fireEvent.change(screen.getByLabelText('Waluta:'), { target: { value: 'PLN' } });
  await pay('Zapłać 129.99 PLN');
  expect(calls.at(-1)).toMatchObject({ currency: 'PLN', bumpProductIds: ['extra'], email: 'buyer@example.com', clientSecret: 'cs_test_2_secret_x' });
  expect(document.cookie).toContain('sellf_currency=PLN'); expect(text()).not.toContain('Pokazujemy ceny');
});
it('shows the order rate when it moved after the page was read', async () => {
  session = body => opened(body, { amount: 2599, fxRate: 0.25, items: [{ productId: 'product', listAmount: 2599, amount: 2599 }] });
  show(); await pay('Zapłać 25.99 EUR');
  expect(text()).toContain('25,99 €'); expect(text()).not.toContain('22,99 €');
});
it.each(['CURRENCY_UNAVAILABLE', 'PRODUCT_CURRENCY_REQUIRED', 'AMOUNT_BELOW_MINIMUM'])('returns to the product currency after %s', async code => {
  session = body => body.currency === 'EUR' ? Response.json({ code, error: 'x' }, { status: 400 }) : opened(body);
  show(); await pay('Zapłać 99.99 PLN');
  expect(screen.getByRole('alert').textContent).toContain('Nie możesz teraz zapłacić w euro');
  expect(calls.map(call => call.currency)).toEqual(['EUR', 'PLN']); expect(text()).not.toContain('€');
});
it.each([['an error', async () => new Response('', { status: 503 })], ['no rates', async () => Response.json({ ...eur, currency: 'PLN', reason: 'product', country: null, currencies: [] })]])(
  'sells in the product currency after %s', async (_, answer) => {
    offer = answer; show(); await pay('Zapłać 99.99 PLN');
    expect(calls[0]).toMatchObject({ currency: 'PLN' }); expect(screen.queryByLabelText('Waluta:')).toBeNull();
  });
it('asks for a new custom amount after a switch', async () => {
  offer = async () => Response.json({ ...eur, currency: 'PLN', reason: 'product', country: null });
  show({ allow_custom_price: true, custom_price_min: 30, sale_price: null }); await pay('Zapłać 119.99 PLN');
  fireEvent.change(screen.getByLabelText('Waluta:'), { target: { value: 'EUR' } });
  const input = document.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  expect(input.value).toBe(''); expect(text()).toContain('6,90 €');
  session = body => opened(body, { amount: 800, items: [{ productId: 'product', listAmount: 800, amount: 800 }] });
  fireEvent.change(input, { target: { value: '8' } }); await pay('Zapłać 8 EUR');
  expect(calls.at(-1)).toMatchObject({ currency: 'EUR', customAmount: 8 });
});
it('offers the regular price in the product currency once the sale is used up', async () => {
  session = body => body.saleSoldOut ? opened(body) : Response.json({ code: 'sale_units_unavailable', left: 0, error: 'x' }, { status: 409 });
  show(); await pay('Zapłać 22.99 EUR');
  expect(text()).toContain('Zapłać w złotych (119,99 zł)');
});
it('counts a fixed discount from the regular price once the sale is used up', async () => {
  // 110 PLN off the main product only: more than the 99.99 sale price, less than the 119.99 regular price.
  // No order amounts from the server: the page shows what it computes itself.
  session = body => body.saleSoldOut ? Response.json({ clientSecret: 'cs_test_x_secret_x', checkoutSessionId: 'cs_test_x', bindingToken: 'x' })
    : Response.json({ code: 'sale_units_unavailable', left: 0, error: 'x' }, { status: 409 });
  show();
  await screen.findByRole('button', { name: /Szablony/ });
  // Applied together with the add-on: alone the discount would make the sale price free.
  state.coupon = { code: 'OFF110', discount_type: 'fixed', discount_value: 110, exclude_order_bumps: true } as never;
  fireEvent.click(screen.getByRole('button', { name: /Szablony/ }));
  await waitFor(() => expect(calls.at(-1)).toMatchObject({ saleSoldOut: true }));
  await waitFor(() => expect(text()).toContain('-25,28 €'));
  // The add-on is what remains, plus the rest of the regular price: 27.99 + 7.00 - 25.28.
  await pay('Zapłać 9.71 EUR');
});
it('sends and renders the same as before without foreign sales', async () => {
  show({}, false); await pay('Zapłać 99.99 PLN');
  expect(offers).toBe(0); expect(calls[0]).not.toHaveProperty('currency'); expect(screen.queryByLabelText('Waluta:')).toBeNull();
});
it('keeps bank transfer in the product currency and offers it again after the switch', async () => {
  show({ checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['organization'], bank_transfer_for: ['organization'] }] } });
  await pay('Zapłać 22.99 EUR');
  expect(text()).toContain('Przelew tradycyjny jest dostępny tylko w złotych.'); expect(screen.queryAllByRole('radio', { name: /przelew/i })).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Przełącz na PLN' }));
  fireEvent.click(await screen.findByRole('radio', { name: /przelew/i }));
  await waitFor(() => expect(text()).toContain('Przelew 119.99 PLN'));
  expect(text()).not.toContain('€'); expect(text()).not.toContain('dostępny tylko');
});
const refusedAmount = (body: Record<string, unknown>) => body.currency === 'EUR' ? Response.json({ code: 'INVALID_CUSTOM_AMOUNT', error: 'x' }, { status: 400 }) : opened(body);
it('reads the rate again and asks for the amount after its minimum moved', async () => {
  session = refusedAmount;
  show({ allow_custom_price: true, custom_price_min: 30, sale_price: null });
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Kurs właśnie się zmienił. Wpisz kwotę w euro jeszcze raz.'));
  await waitFor(() => expect(offers).toBe(2));
  expect(document.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe(''); expect(calls).toHaveLength(1);
});
it('explains the product currency when the new read no longer offers the refused one', async () => {
  session = refusedAmount;
  offer = async () => Response.json(offers === 1 ? eur : { ...eur, currency: 'PLN', reason: 'product', country: null, currencies: [] });
  show({ allow_custom_price: true, custom_price_min: 30, sale_price: null });
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Nie możesz teraz zapłacić w euro, dlatego pokazujemy cenę w złotych'));
  expect(text()).toContain('30,00 zł'); expect(calls).toHaveLength(1);
});
it('sells in the product currency when the currency is not known within four seconds', async () => {
  const expiry = new AbortController(); const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(expiry.signal);
  offer = () => new Promise((_, reject) => expiry.signal.addEventListener('abort', () => reject(expiry.signal.reason)));
  show(); await waitFor(() => expect(offers).toBe(1));
  expect(timeout).toHaveBeenNthCalledWith(1, 4000); expect(calls).toEqual([]);
  await act(async () => expiry.abort()); await pay('Zapłać 99.99 PLN');
  expect(calls[0]).toMatchObject({ currency: 'PLN' }); timeout.mockRestore();
});
it('names one amount after a sale has ended', async () => {
  session = body => opened(body, { amount: 2985, items: [{ productId: 'product', listAmount: 2985, amount: 2985 }] });
  show({ price: 129.9, sale_price: 129, sale_price_until: '2020-01-01T00:00:00Z' }); await pay('Zapłać 29.85 EUR');
  expect(track).toHaveBeenCalledWith('view_item', expect.objectContaining({ value: 29.85, currency: 'EUR' }));
  expect(text()).not.toContain('30,00 €');
});
it.each([[false, 'Stripe doliczy do niej podatek', 'jest ostateczna'], [true, 'jest ostateczna', 'doliczy']])(
  'promises a final amount only when Stripe Tax adds nothing (price with VAT: %s)', async (included, shown, absent) => {
    show({ price_includes_vat: included, vat_rate: 23 }, true, 'stripe_tax');
    await waitFor(() => expect(screen.getByTestId('buyer-currency-summary').textContent).toContain(shown));
    expect(screen.getByTestId('buyer-currency-summary').textContent).not.toContain(absent);
  });
it('adds no empty block above a custom amount without foreign sales', async () => {
  show({ allow_custom_price: true, custom_price_min: 30, sale_price: null }, false); await pay('Zapłać 119.99 PLN');
  expect(document.querySelector('fieldset > div:empty')).toBeNull();
});
it('opens a linked amount equal to the minimum without an error', async () => {
  params.set('amount', '10');
  offer = async () => Response.json({ ...eur, currencies: [{ ...eur.currencies[0], rate: 0.2291 }] });
  session = body => opened(body, { amount: 230, fxRate: 0.2291, items: [{ productId: 'product', listAmount: 230, amount: 230 }] });
  show({ allow_custom_price: true, custom_price_min: 10, sale_price: null }); await pay('Zapłać 2.3 EUR');
  expect(calls[0]).toMatchObject({ currency: 'EUR', customAmount: 2.3 });
});
it('does not call an amount invalid before the buyer types one in the new currency', async () => {
  offer = async () => Response.json({ ...eur, currency: 'PLN', reason: 'product', country: null });
  show({ allow_custom_price: true, custom_price_min: 30, sale_price: null }); await pay('Zapłać 119.99 PLN');
  const before = calls.length;
  fireEvent.change(screen.getByLabelText('Waluta:'), { target: { value: 'EUR' } });
  const input = document.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  expect(input.value).toBe('');
  const invalid = () => [pl.checkout.customPrice.invalidAmount, pl.checkout.invalidAmount].filter(message => text().includes(message));
  expect(invalid()).toEqual([]);
  for (const button of screen.queryAllByRole('button', { name: /^Zapłać \d/ })) expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(calls).toHaveLength(before);
  fireEvent.change(input, { target: { value: '8' } }); fireEvent.change(input, { target: { value: '' } });
  expect(text()).toContain(pl.checkout.customPrice.invalidAmount);
});

vi.mock('@stripe/react-stripe-js', () => ({ EmbeddedCheckoutProvider: () => null, EmbeddedCheckout: () => null }));
const limited = { price: 100, sale_price: 50, sale_quantity_limit: 1 };
const amountText = (id: string) => screen.getByTestId(id).textContent?.replace(/\u00a0/g, ' ');
const newPrice = 'Cena się zmieniła. Sprawdź nową kwotę przed zapłatą.';
const priced = (body: Record<string, unknown>, amount: number) => opened(body, {
  amount, items: [{ productId: 'product', listAmount: amount, amount }],
});
it.each([limited, { price: 50, sale_price: null }, { price: 100, sale_price: 50 }])('shows the saved price before Pay for %o', async fields => {
  session = body => priced(body, 10000);
  show(fields, false);
  await pay('Zapłać 100 PLN');
  expect(amountText('order-summary-total')).toBe('100,00 zł');
  expect(amountText('product-price-display')).toBe('100,00 zł');
  expect(screen.queryByTestId('sale-quantity-remaining')).toBeNull();
  expect(screen.getByRole('alert').textContent).toBe(newPrice);
});
it('keeps the active sale without a notice for a matching order', async () => {
  session = body => priced(body, 5000);
  show(limited, false);
  await pay('Zapłać 50 PLN');
  expect(amountText('order-summary-total')).toBe('50,00 zł');
  expect(screen.getByTestId('sale-quantity-remaining')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
it('shows the updated sale price in both currencies', async () => {
  session = body => opened(body, { amount: 2299, baseUnitPrice: 100 });
  show(limited);
  await pay('Zapłać 22.99 EUR');
  expect(text()).toContain('Zapłać w złotych (100,00 zł)');
  expect(screen.queryByTestId('sale-quantity-remaining')).toBeNull();
  expect(text()).toContain(newPrice);
});
it('uses the saved add-on price and coupon in the breakdown', async () => {
  state.coupon = { code: 'HALF', discount_type: 'percentage', discount_value: 50 };
  session = body => opened(body, { amount: 7000, discount: 7000, items: [
    { productId: 'product', listAmount: 10000, amount: 5000 }, { productId: 'extra', listAmount: 4000, amount: 2000 },
  ] });
  show(limited, false);
  fireEvent.click(await screen.findByRole('button', { name: /Szablony/ }));
  await pay('Zapłać 70 PLN');
  expect(amountText('order-summary-total')).toBe('70,00 zł');
  expect(text()).toContain('Szablony40,00 zł');
  expect(text()).toContain('-70,00 zł');
});
it('shows the saved amount beside Managed Payments', async () => {
  session = body => priced(body, 10000);
  show({ ...limited, sales_mode: 'managed', slug: 'managed-price' }, false);
  fireEvent.click(await screen.findByRole('button', { name: pl.checkout.managed.proceed }));
  await screen.findByTestId('managed-payment');
  expect(amountText('order-summary-total')).toBe('100,00 zł');
  expect(screen.queryByTestId('sale-quantity-remaining')).toBeNull();
  expect(text()).toContain(newPrice);
});
it('keeps the order amount without a notice when the sale ends by date while the checkout is open', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-01-01T12:00:00Z') });
  try {
    const fields = { price: 100, sale_price: 50, sale_price_until: '2030-01-01T12:01:00Z' };
    session = body => priced(body, 5000);
    const view = () => React.createElement(NextIntlClientProvider, { locale: 'pl', messages: pl, timeZone: 'UTC' },
      React.createElement(PaidProductForm, { product: { ...product, ...fields }, collectTermsOfService: false, buyerCurrency: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
    const { rerender } = render(view());
    await pay('Zapłać 50 PLN');
    vi.setSystemTime(new Date('2030-01-01T12:02:00Z'));
    rerender(view());
    expect(amountText('order-summary-total')).toBe('50,00 zł');
    expect(amountText('product-price-display')).toBe('50,00 zł');
    expect(screen.getByRole('button', { name: 'Zapłać 50 PLN' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('replaces the pre-tax quote with the session amount in both summaries', async () => {
  show({ price_includes_vat: false, vat_rate: 23 }, true, 'stripe_tax');
  await pay('Zapłać 22.99 EUR');
  await waitFor(() => expect(tax.publish).toBeDefined());
  act(() => tax.publish!({ amount: 28.28, tax: 5.29 }));
  expect(screen.getByTestId('order-summary-total').textContent).toContain('28,28');
  const summary = screen.getByTestId('buyer-currency-summary').textContent!.replace(/\u00a0/g, ' ');
  expect(summary).toContain('Kwota 28,28 € jest ostateczna');
  expect(summary).toContain('VAT 5,29 €');
  expect(summary).not.toContain('doliczy');
});

it('uses the same Stripe amount after the trial in the product and summary', async () => {
  session = body => opened(body, { trialDays: 7 });
  show({ product_type: 'subscription', recurring_price: 200, price: 200, sale_price: null,
    billing_interval: 'month', billing_interval_count: 1, trial_days: 7, price_includes_vat: false }, false, 'stripe_tax');
  await waitFor(() => expect(tax.publish).toBeDefined());
  act(() => tax.publish!({ amount: 238, tax: 38 }));
  expect(screen.getByTestId('trial-terms').textContent).toContain('238,00');
  expect(screen.getByTestId('trial-later-total').textContent).toContain('238,00');
});
