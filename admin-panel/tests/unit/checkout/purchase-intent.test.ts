// @vitest-environment happy-dom
/** Purchase intent starts the checkout session. @see app/[locale]/checkout/[slug]/components/PaidProductForm.tsx */
import React from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { Product } from '@/types';
import type { AppliedCoupon } from '@/types/coupon';
const mocks = vi.hoisted(() => ({ track: vi.fn(), fetch: vi.fn(), confirm: vi.fn(), validate: vi.fn(async () => ({ type: 'success' })), stripe: vi.fn(() => Promise.resolve(null)), coupon: null as AppliedCoupon | null, verifying: false, transfer: vi.fn(), search: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => React.useMemo(() => new URLSearchParams(mocks.search), [mocks.search]) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, isAdmin: false, loading: false }) }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ stripePublishableKey: 'pk_test_example' }) }));
vi.mock('@/components/providers/theme-provider', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
vi.mock('@/lib/stripe/client', () => ({ getStripeClient: mocks.stripe }));
vi.mock('@/lib/orders/transfer-public', () => ({ getTransferAvailability: mocks.transfer }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: mocks.track }) }));
vi.mock('@/hooks/useOrderBumps', () => ({ useOrderBumps: () => ({ orderBumps: [] }) }));
vi.mock('@/hooks/useOto', () => ({ useOto: () => ({}) }));
vi.mock('@/hooks/useFreeAccess', () => ({ useFreeAccess: () => ({}) }));
vi.mock('@/hooks/useCheckoutRedirect', () => ({ useCheckoutRedirect: () => ({ hasAccess: false }) }));
vi.mock('@/app/[locale]/checkout/[slug]/components/ProductShowcase', () => ({ default: () => null }));
vi.mock('@/hooks/useInvoiceData', () => ({ useInvoiceData: () => ({ fullName: 'Test Buyer', setFullName: vi.fn(), isLoadingProfile: false }) }));
vi.mock('@/components/DemoCheckoutNotice', () => ({ default: () => null }));
vi.mock('@/app/[locale]/checkout/[slug]/components/PwywSection', () => ({ default: ({ isFreeAccess }: { isFreeAccess: boolean }) => isFreeAccess ? React.createElement('div', { 'data-testid': 'free-access-view' }, 'Free access') : null }));
vi.mock('@/components/checkout/InvoiceSection', () => ({ default: () => null }));
vi.mock('@/hooks/useCoupon', () => ({ useCoupon: () => ({ appliedCoupon: mocks.coupon, couponCode: '', setCouponCode: vi.fn(), showCouponInput: false, isVerifyingCoupon: mocks.verifying, couponError: null, removeCoupon: vi.fn(), handleVerifyCoupon: vi.fn(), applyOtoCoupon: vi.fn() }) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  useCheckoutElements: () => React.useMemo(() => ({
    type: 'success',
    checkout: {
      runServerUpdate: async (run: () => Promise<void>) => { await run(); return { type: 'success' }; },
      confirm: mocks.confirm,
      validateElements: mocks.validate,
      updateEmail: async () => ({ type: 'success' }),
      updateBillingAddress: async () => ({ type: 'success' }),
    },
  }), []),
  PaymentElement: ({ onReady }: { onReady: () => void }) => {
    React.useEffect(() => { onReady(); }, [onReady]);
    return React.createElement('div', { 'data-testid': 'payment-fields' });
  },
}));
import PaymentCheck from '@/app/[locale]/checkout/[slug]/components/PaymentCheck';
import PaidProductForm from '@/app/[locale]/checkout/[slug]/components/PaidProductForm';
afterEach(() => { vi.useRealTimers(); cleanup(); window.sessionStorage.clear(); vi.unstubAllGlobals(); vi.clearAllMocks(); mocks.coupon = null; mocks.verifying = false; mocks.search = ''; });
it.each(['en', 'pl'] as const)('%s: starts online payment exactly once without a separate continue step', async locale => {
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ clientSecret: 'cs_test_secret', checkoutSessionId: 'cs_test' }) });
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Course', slug: crypto.randomUUID(), price: 49, currency: 'PLN', vat_rate: 0 } as Product,
    collectTermsOfService: false,
  })));
  expect(mocks.track).toHaveBeenCalledWith('view_item', expect.anything());
  const label = locale === 'pl' ? 'Przejdź do płatności' : 'Continue to payment';
  expect(screen.queryByRole('button', { name: label, exact: true })).toBeNull();
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledWith('/api/create-payment-intent', expect.anything()));
  expect(mocks.stripe).toHaveBeenCalledWith('pk_test_example');
  expect(mocks.fetch.mock.calls.filter(call => call[0] === '/api/create-payment-intent')).toHaveLength(1);
  expect(mocks.track).toHaveBeenCalledWith('begin_checkout', expect.anything());
  expect(mocks.track.mock.calls.filter(([event]) => event === 'add_to_cart')).toEqual([['add_to_cart', { value: 49, currency: 'PLN', items: [{ item_id: 'test-product', item_name: 'Course', price: 49, quantity: 1 }] }]]);
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
  expect(screen.queryByRole('button', { name: label, exact: true })).toBeNull();
  expect(screen.getByRole('button', { name: locale === 'pl' ? /Zapłać.*49/ : /Pay.*49/ })).toBeTruthy();
});

it.each([false, true])('closes an unpaid session on departure (cached: %s)', async persisted => {
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ clientSecret: 'cs_test_first_secret_value', checkoutSessionId: 'cs_test_first', bindingToken: 'binding-first' }) });
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Course', slug: crypto.randomUUID(), price: 49, currency: 'PLN', vat_rate: 0 } as Product,
    collectTermsOfService: false,
  })));
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
  act(() => { window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted })); });
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
  const [url, options] = mocks.fetch.mock.calls[1];
  expect(url).toBe('/api/create-payment-intent');
  expect(options.keepalive).toBe(true);
  expect(JSON.parse(options.body)).toEqual({ productId: 'test-product', clientSecret: 'cs_test_first_secret_value', checkoutSessionId: 'cs_test_first', bindingToken: 'binding-first', expireOnly: true });
  if (persisted) {
    await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
    expect(screen.queryByRole('button', { name: 'Continue to payment', exact: true })).toBeNull();
      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(3));
    expect(mocks.track.mock.calls.filter(([event]) => event === 'begin_checkout')).toHaveLength(2);
  }
});

it('preserves confirmation redirects and restores departure cleanup after a failed confirmation', async () => {
  mocks.fetch.mockImplementation(async () => ({ ok: true, json: async () => ({ clientSecret: 'cs_test_first_secret_value', checkoutSessionId: 'cs_test_first', bindingToken: 'binding-first' }) }));
  let finishConfirmation!: (result: unknown) => void;
  mocks.confirm.mockImplementation(() => new Promise(resolve => { finishConfirmation = resolve; }));
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Course', slug: crypto.randomUUID(), price: 49, currency: 'PLN', vat_rate: 0 } as Product,
    collectTermsOfService: false,
  })));
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
  fireEvent.change(screen.getByRole('textbox', { name: 'Email', exact: true }), { target: { value: 'buyer@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: /Pay/ }));
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
  await act(async () => { window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false })); });
  const expirations = () => mocks.fetch.mock.calls.filter(([, options]) => JSON.parse(options.body).expireOnly);
  expect(expirations()).toHaveLength(0);
  await act(async () => finishConfirmation({ type: 'error', error: { message: 'Please try another payment method' } }));
  expect(screen.getByText('Please try another payment method')).toBeTruthy();
  await act(async () => { window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false })); });
  await waitFor(() => expect(expirations()).toHaveLength(1));
});

it('automatically reloads payment after returning to a cached page from confirmation', async () => {
  mocks.fetch.mockImplementation(async () => ({ ok: true, json: async () => ({ clientSecret: 'cs_test_first_secret_value', checkoutSessionId: 'cs_test_first', bindingToken: 'binding-first' }) }));
  mocks.confirm.mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Course', slug: crypto.randomUUID(), price: 49, currency: 'PLN', vat_rate: 0 } as Product,
    collectTermsOfService: false,
  })));
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
  fireEvent.change(screen.getByRole('textbox', { name: 'Email', exact: true }), { target: { value: 'buyer@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: /Pay/ }));
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
  await act(async () => { window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true })); });
  await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
  expect(screen.queryByRole('button', { name: 'Continue to payment', exact: true })).toBeNull();
  await waitFor(() => expect(mocks.fetch.mock.calls.filter(([, options]) => JSON.parse(options.body).expireOnly)).toHaveLength(1));
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
  await act(async () => { window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false })); });
  await waitFor(() => expect(mocks.fetch.mock.calls.filter(([, options]) => JSON.parse(options.body).expireOnly)).toHaveLength(2));
});

it('keeps the order breakdown and decline action available before, during and after payment initialization', async () => {
  let finishRequest!: (value: unknown) => void;
  mocks.fetch.mockImplementation(() => new Promise(resolve => { finishRequest = resolve; }));
  mocks.coupon = { code: 'SAVE20', discount_type: 'percentage', discount_value: 20 };
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.search = 'oto=1&downsell_slug=cheaper&downsell_coupon=LESS';
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Course', slug: crypto.randomUUID(), price: 100, currency: 'USD', vat_rate: 0 } as Product,
    collectTermsOfService: false,
  })));
  function expectDecisionControls() {
    expect(screen.getAllByText('Total', { exact: true })).toHaveLength(1);
    expect(screen.getByText('Discount (SAVE20)', { exact: true })).toBeTruthy();
    expect(screen.getByText('-$20.00', { exact: true })).toBeTruthy();
    expect(screen.getByTestId('order-summary-total').textContent).toBe('$80.00');
    expect(screen.getByTestId('oto-decline-button').getAttribute('href')).toBe('/en/checkout/cheaper?coupon=LESS&oto=1');
  }
  expectDecisionControls();
  await waitFor(() => expect(mocks.fetch.mock.calls.filter(call => call[0] === '/api/create-payment-intent')).toHaveLength(1));
  expectDecisionControls();
  await act(async () => finishRequest({ ok: true, json: async () => ({ clientSecret: 'cs_test_secret', checkoutSessionId: 'cs_test' }) }));
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
  expectDecisionControls();
  expect(mocks.fetch.mock.calls.filter(call => call[0] === '/api/create-payment-intent')).toHaveLength(1);
});


it.each([['month', 'month'], ['year', 'year']] as const)('retains the %s subscription interval in the total through payment initialization', async (interval, label) => {
  let finishRequest!: (value: unknown) => void;
  mocks.fetch.mockImplementation(() => new Promise(resolve => { finishRequest = resolve; }));
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Subscription', slug: crypto.randomUUID(), price: 0, product_type: 'subscription', recurring_price: 99, billing_interval: interval, billing_interval_count: 1, currency: 'USD', vat_rate: 0 } as Product,
    collectTermsOfService: false,
  })));
  function expectInterval() {
    expect(screen.getAllByTestId('order-summary-total')).toHaveLength(1);
    expect(screen.getByTestId('order-summary-total').textContent).toBe(`$99.00 / ${label}`);
  }
  expectInterval();
  await waitFor(() => expect(mocks.fetch.mock.calls.filter(call => call[0] === '/api/create-payment-intent')).toHaveLength(1));
  expectInterval();
  await act(async () => finishRequest({ ok: true, json: async () => ({ clientSecret: 'cs_test_secret', checkoutSessionId: 'cs_test' }) }));
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
  expectInterval();
  expect(mocks.fetch.mock.calls.filter(call => call[0] === '/api/create-payment-intent')).toHaveLength(1);
});

it('keeps checkout quantity editable before and during payment initialization', async () => {
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ clientSecret: 'cs_test_secret', checkoutSessionId: 'cs_test' }) });
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Course', slug: crypto.randomUUID(), price: 49, currency: 'PLN', vat_rate: 0,
      checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 10, mode: 'checkout' }] } } as Product,
    collectTermsOfService: false,
  })));
  const quantity = screen.getByLabelText('Quantity');
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
  fireEvent.change(quantity, { target: { value: '0' } });
  expect(screen.getByLabelText('Quantity')).toBe(quantity);
  expect((quantity as HTMLInputElement).value).toBe('0');
  const creates = () => mocks.fetch.mock.calls.filter(([, options]) => !JSON.parse(options.body).expireOnly);
  expect(creates()).toHaveLength(1);
  fireEvent.change(quantity, { target: { value: '2' } });
  await waitFor(() => expect(creates()).toHaveLength(2));
  expect(JSON.parse(creates()[1][1].body).quantity).toBe(2);
});

it.each([true, false])('resolves transfer availability before deciding how to initialize (enabled=%s)', async enabled => {
  let resolve!: (value: { enabled: boolean; dueDays: number }) => void;
  mocks.transfer.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  mocks.fetch.mockImplementation(() => new Promise(() => {})); vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Course', slug: crypto.randomUUID(), price: 49, currency: 'PLN', checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['organization'], bank_transfer_for: ['organization'] }] } } as Product,
    collectTermsOfService: false,
  })));
  expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.stripe).not.toHaveBeenCalled();
  await act(async () => resolve({ enabled, dueDays: 14, reservationHours: null }));
  if (enabled) {
    expect(screen.getByText('Choose a payment method to continue.')).toBeTruthy();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Continue to payment', exact: true })).toBeNull();
    const online = screen.getByRole('radio', { name: 'Pay online', exact: true }) as HTMLInputElement;
    expect(online.checked).toBe(false);
    expect((screen.getByRole('radio', { name: /bank transfer/i }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(online);
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
  }
  else await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
});
it('waits for a linked coupon before creating the first online session', async () => {
  mocks.verifying = true; mocks.fetch.mockImplementation(() => new Promise(() => {})); vi.stubGlobal('fetch', mocks.fetch);
  const element = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Course', slug: crypto.randomUUID(), price: 49, currency: 'PLN' } as Product, collectTermsOfService: false,
  }));
  const view = render(element()); expect(mocks.fetch).not.toHaveBeenCalled();
  mocks.verifying = false; view.rerender(element());
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
});

it('locks shared profile fields while confirming payment and unlocks after a decline', async () => {
  mocks.fetch.mockImplementation(async () => ({ ok: true, json: async () => ({ clientSecret: 'cs_test_first_secret_value', checkoutSessionId: 'cs_test_first', bindingToken: 'binding-first' }) }));
  let finish!: (value: unknown) => void;
  mocks.confirm.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Course', slug: crypto.randomUUID(), price: 49, currency: 'PLN', vat_rate: 0,
      checkout_profile: { v: 1, modules: [{ id: 'phone', required: false }] } } as Product,
    collectTermsOfService: false,
  })));
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
  fireEvent.change(screen.getByRole('textbox', { name: 'Email', exact: true }), { target: { value: 'buyer@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: /Pay/ }));
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
  expect((document.getElementById('phone') as HTMLInputElement).disabled).toBe(true);
  await act(async () => finish({ type: 'error', error: { message: 'Choose another payment method' } }));
  expect((document.getElementById('phone') as HTMLInputElement).disabled).toBe(false);
});

it('collects event email before creating a hold and starts automatically after a valid address is committed', async () => {
  mocks.fetch.mockImplementation(async url => ({ ok: true, json: async () => url.includes('/availability')
    ? { sessions: [{ id: 'event-session', startsAt: '2099-01-01T12:00:00Z', endsAt: null, timezone: 'UTC', title: 'Workshop', venue: null, extraDays: null, remaining: 5, soldOut: false,
      currentTier: { id: 'tier', label: null, price: 49, seatsLeft: 5, endsAt: null }, nextTierPrice: null, cheaperSoldOut: false }] }
    : { clientSecret: 'cs_test_first_secret_value', checkoutSessionId: 'cs_test_first', bindingToken: 'binding-first' } }));
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Workshop', slug: crypto.randomUUID(), price: 49, currency: 'PLN', event_mode: true } as Product,
    collectTermsOfService: false,
  })));
  await screen.findByRole('radio');
  const creates = () => mocks.fetch.mock.calls.filter(([url, options]) => url === '/api/create-payment-intent' && !JSON.parse(options.body).expireOnly);
  expect(creates()).toHaveLength(0);
  const email = screen.getByLabelText(en.events.email);
  fireEvent.change(email, { target: { value: 'incomplete' } }); fireEvent.blur(email);
  expect(creates()).toHaveLength(0);
  fireEvent.change(email, { target: { value: 'attendee@example.com' } }); fireEvent.blur(email);
  await waitFor(() => expect(creates()).toHaveLength(1));
  expect(JSON.parse(creates()[0][1].body)).toMatchObject({ email: 'attendee@example.com', sessionId: 'event-session' });
  expect(screen.queryByRole('button', { name: 'Continue to payment', exact: true })).toBeNull();
});

it.each(['product_page', 'checkout'] as const)('keeps %s quantity editable when a coupon initially makes the basket free', async mode => {
  mocks.coupon = { id: 'coupon', code: 'FIXED350', discount_type: 'fixed', discount_value: 350, currency: 'PLN' } as AppliedCoupon;
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ clientSecret: 'cs_test_secret', checkoutSessionId: 'cs_test' }) });
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Workshop', slug: crypto.randomUUID(), price: 100, currency: 'PLN', vat_rate: 0,
      checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 5, mode }] } } as Product,
    collectTermsOfService: false,
  })));
  expect(screen.getByTestId('free-access-view')).toBeTruthy();
  const creates = () => mocks.fetch.mock.calls.filter(([url, options]) => url === '/api/create-payment-intent' && !JSON.parse(options.body).expireOnly);
  expect(creates()).toHaveLength(0);
  const quantity = screen.getByLabelText('Quantity') as HTMLInputElement;
  act(() => quantity.focus());
  fireEvent.change(quantity, { target: { value: '5' } });
  await waitFor(() => expect(creates()).toHaveLength(1));
  expect(JSON.parse(creates()[0][1].body)).toMatchObject({ quantity: 5, couponCode: 'FIXED350' });
  expect(screen.getByLabelText('Quantity')).toBe(quantity);
  expect(document.activeElement).toBe(quantity);
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
});

it.each([[409, 'soldOut'], [429, 'holdLimit']] as const)('recovers from event response %s by editing quantity without reloading', async (status, message) => {
  let remaining = 5;
  let attempts = 0;
  mocks.fetch.mockImplementation(async (url, options) => {
    if (url.includes('/availability')) return { ok: true, json: async () => ({ sessions: [{ id: 'event-session', startsAt: '2099-01-01T12:00:00Z', endsAt: null, timezone: 'UTC', title: 'Workshop', venue: null, extraDays: null, remaining, soldOut: false,
      currentTier: { id: 'tier', label: null, price: 49, seatsLeft: null, endsAt: null }, nextTierPrice: null, cheaperSoldOut: false }] }) };
    if (JSON.parse(options.body).expireOnly) return { ok: true };
    attempts++;
    if (attempts === 1) { remaining = 3; return { ok: false, status, json: async () => ({ error: 'sold_out' }) }; }
    return { ok: true, json: async () => ({ clientSecret: 'cs_test_first_secret_value', checkoutSessionId: 'cs_test_first' }) };
  });
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Workshop', slug: crypto.randomUUID(), price: 49, currency: 'PLN', event_mode: true,
      checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 100, mode: 'checkout' }] } } as Product, collectTermsOfService: false,
  })));
  await screen.findByRole('radio');
  fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '4' } });
  const email = screen.getByLabelText(en.events.email);
  fireEvent.change(email, { target: { value: 'attendee@example.com' } }); fireEvent.blur(email);
  await screen.findByText(en.events[message]);
  expect(screen.queryByText(en.checkout.paymentError)).toBeNull();
  expect(attempts).toBe(1);
  fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '2' } });
  await waitFor(() => expect(screen.getByTestId('payment-fields')).toBeTruthy());
  expect(attempts).toBe(2);
  const creates = mocks.fetch.mock.calls.filter(([url, options]) => url === '/api/create-payment-intent' && !JSON.parse(options.body).expireOnly);
  expect(JSON.parse(creates[1][1].body)).toMatchObject({ quantity: 2, email: 'attendee@example.com', sessionId: 'event-session' });
});

it('shows the remaining session seats and blocks excessive quantity before requesting a hold', async () => {
  mocks.fetch.mockImplementation(async url => ({ ok: true, json: async () => url.includes('/availability')
    ? { sessions: [{ id: 'event-session', startsAt: '2099-01-01T12:00:00Z', endsAt: null, timezone: 'UTC', title: 'Workshop', remaining: 3, soldOut: false,
      currentTier: { id: 'tier', price: 49, seatsLeft: null }, nextTierPrice: null }] }
    : { clientSecret: 'cs_test_first_secret_value', checkoutSessionId: 'cs_test_first' } }));
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, {
    product: { id: 'test-product', name: 'Workshop', slug: crypto.randomUUID(), price: 49, currency: 'PLN', event_mode: true,
      checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 100, mode: 'checkout' }] } } as Product, collectTermsOfService: false,
  })));
  await screen.findByRole('radio');
  expect(screen.getAllByText('3 seats left at this price').length).toBeGreaterThan(0);
  expect(screen.getByText('From 1 to 3')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '4' } });
  const email = screen.getByLabelText(en.events.email);
  fireEvent.change(email, { target: { value: 'attendee@example.com' } }); fireEvent.blur(email);
  await act(async () => {});
  expect(mocks.fetch.mock.calls.filter(([url]) => url === '/api/create-payment-intent')).toHaveLength(0);
  expect(screen.getByLabelText('Quantity').getAttribute('aria-invalid')).toBe('true');
});

it.each([20, 100, 0])('waits after a lost confirmation with a discount of %i percent', async discount => {
  const product = { id: crypto.randomUUID(), name: 'Course', slug: crypto.randomUUID(), price: 100, currency: 'USD' } as Product;
  const pair = { clientSecret: 'cs_test_first_secret_value', bindingToken: 'binding-first' };
  const sessions: string[] = [];
  const checks: unknown[] = [];
  let failed = false;
  mocks.fetch.mockImplementation(async (url, init) => {
    if (url === '/api/update-payment-metadata') return Response.json({ success: true });
    const body = JSON.parse(init.body);
    if (body.expireOnly) {
      checks.push(body);
      if (checks.length === 2) throw new TypeError('Network error');
      if (checks.length === 3) return Response.json({}, { status: 429 });
      return failed ? Response.json({ success: true }) : Response.json({ code: 'CHECKOUT_PAYMENT_PENDING' }, { status: 409 });
    }
    sessions.push(body.couponCode ?? 'regular');
    return Response.json({ ...pair, checkoutSessionId: 'cs_test_first' });
  });
  vi.stubGlobal('fetch', mocks.fetch);
  if (discount === 0) mocks.confirm.mockRejectedValueOnce(new TypeError('Network error'));
  else mocks.confirm.mockResolvedValueOnce({ type: 'error', error: { code: null, message: 'We are experiencing issues connecting to our payments provider.' } });
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false }));
  const view = render(tree());
  await screen.findByTestId('payment-fields');
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: product.slug + '@example.com' } });
  vi.useFakeTimers();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Pay/ })));
  expect(mocks.confirm).toHaveBeenCalledOnce();
  if (discount) mocks.coupon = { code: 'SAVE', discount_type: 'percentage', discount_value: discount };
  view.rerender(tree());
  await act(async () => {});
  expect(sessions).toEqual(['regular']);
  expect(screen.queryByTestId('free-access-view')).toBeNull();
  expect(screen.queryByRole('button', { name: /Pay/ })).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('Please don’t pay again');
  expect(checks).toHaveLength(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(checks).toEqual([expect.objectContaining(pair)]);
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(checks).toHaveLength(3);
  expect(sessions).toEqual(['regular']);
  expect(screen.getByRole('status').textContent).toContain('Please don’t pay again');
  failed = true;
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  if (discount === 100) expect(screen.getByTestId('free-access-view')).toBeTruthy();
  else expect((screen.getByRole('button', { name: discount ? /Pay.*80/ : /Pay.*100/ }) as HTMLButtonElement).disabled).toBe(false);
  if (discount) expect(screen.getByRole('alert').textContent).toContain('We are experiencing issues connecting to our payments provider.');
  expect(sessions).toEqual(discount === 100 ? ['regular'] : ['regular', discount ? 'SAVE' : 'regular']);
});

it.each([20, 100])('follows the original session after a discount of %i percent returns a pending payment', async discount => {
  const product = { id: crypto.randomUUID(), name: 'Course', slug: crypto.randomUUID(), price: 100, currency: 'USD' } as Product;
  const pair = { clientSecret: 'cs_test_first_secret_value', bindingToken: 'binding-first' };
  let paid = false;
  const requests: Record<string, unknown>[] = [];
  mocks.fetch.mockImplementation(async (_, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    if (requests.length === 1) return Response.json({ ...pair, checkoutSessionId: 'cs_test_first' });
    return Response.json({ code: paid ? 'CHECKOUT_PAYMENT_PAID' : 'CHECKOUT_PAYMENT_PENDING' }, { status: 409 });
  });
  const redirect = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  vi.stubGlobal('fetch', mocks.fetch);
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'pl', messages: pl },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false }));
  try {
    const view = render(tree());
    await screen.findByTestId('payment-fields');
    vi.useFakeTimers();
    mocks.coupon = { code: 'SAVE', discount_type: 'percentage', discount_value: discount };
    await act(async () => { view.rerender(tree()); });
    expect(requests[1]).toMatchObject({ ...pair, cancelAction: true, ...(discount === 100 ? { expireOnly: true } : { couponCode: 'SAVE' }) });
    expect(screen.getByRole('status').textContent).toContain('Nie płać ponownie');
    expect(screen.queryByTestId('free-access-view')).toBeNull();
    expect(screen.queryByTestId('payment-fields')).toBeNull();
    paid = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(requests.at(-1)).toMatchObject({ ...pair, expireOnly: true });
    expect(redirect).toHaveBeenCalledWith(expect.stringContaining('/payment/success?session_id=cs_test_first&'));
    expect(redirect).toHaveBeenCalledOnce();
    expect(window.sessionStorage.getItem('sellf:checkout-session:' + product.slug)).toBeNull();
  } finally { vi.useRealTimers(); redirect.mockRestore(); }
});

it('checks the saved payment before a full discount on a reloaded page', async () => {
  const product = { id: crypto.randomUUID(), name: 'Course', slug: crypto.randomUUID(), price: 100, currency: 'USD' } as Product;
  const pair = { clientSecret: 'cs_test_reload_secret_value', bindingToken: 'binding', userId: null, closed: true };
  window.sessionStorage.setItem('sellf:checkout-session:' + product.slug, JSON.stringify(pair));
  mocks.coupon = { code: 'FREE', discount_type: 'percentage', discount_value: 100 };
  mocks.fetch.mockImplementation(async () => Response.json({ code: 'CHECKOUT_PAYMENT_PENDING' }, { status: 409 }));
  vi.stubGlobal('fetch', mocks.fetch);
  await act(async () => { render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false }))); });
  expect(screen.queryByTestId('free-access-view')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('Please don’t pay again');
  expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({ expireOnly: true, clientSecret: pair.clientSecret });
});

it('keeps incomplete card fields available for correction', async () => {
  const product = { id: crypto.randomUUID(), name: 'Course', slug: crypto.randomUUID(), price: 100, currency: 'USD' } as Product;
  mocks.fetch.mockImplementation(async () => Response.json({ clientSecret: 'cs_test_first_secret_value', bindingToken: 'binding' }));
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.validate.mockResolvedValueOnce({ type: 'error' });
  mocks.confirm.mockResolvedValueOnce({ type: 'error', error: { code: null, message: 'Your card number is incomplete.' } });
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false })));
  const fields = await screen.findByTestId('payment-fields');
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: product.slug + '@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: /Pay/ }));
  expect(await screen.findByText('Your card number is incomplete.')).toBeTruthy();
  expect(screen.getByTestId('payment-fields')).toBe(fields);
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
});

it.each(['back', 'reload', 'lost'])('waits for bank approval on %s and only reopens after confirmed closure', async source => {
  const product = { id: crypto.randomUUID(), name: 'Course', slug: crypto.randomUUID(), price: 100, currency: 'USD' } as Product;
  const pair = { clientSecret: 'cs_test_bank_secret_value', bindingToken: 'binding', userId: null };
  const key = 'sellf:checkout-session:' + product.slug;
  if (source === 'reload') window.sessionStorage.setItem(key, JSON.stringify(pair));
  const requests: Record<string, unknown>[] = [];
  let close!: () => void;
  mocks.fetch.mockImplementation(async (url, init) => {
    if (url === '/api/update-payment-metadata') return Response.json({ success: true });
    const body = JSON.parse(init.body);
    requests.push(body);
    if (!body.clientSecret) return Response.json({ ...pair, checkoutSessionId: 'cs_test_bank' });
    if (body.cancelAction) return new Promise<Response>(resolve => { close = () => resolve(Response.json({ success: true })); });
    return Response.json({ code: 'CHECKOUT_PAYMENT_ACTION' }, { status: 409 });
  });
  vi.stubGlobal('fetch', mocks.fetch);
  if (source === 'lost') mocks.confirm.mockResolvedValueOnce({ type: 'error', error: { code: null, message: 'Authentication was cancelled.' } });
  if (source === 'back') mocks.confirm.mockReturnValueOnce(new Promise(() => {}));
  vi.useFakeTimers();
  await act(async () => { render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false }))); });
  if (source !== 'reload') {
    fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: product.slug + '@example.com' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Pay/ })));
    if (source === 'back') {
      await act(async () => { window.dispatchEvent(new Event('pagehide')); });
      expect(requests).toHaveLength(1);
      await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
    }
  }
  const restart = screen.getByRole('button', { name: 'Start over' });
  expect(screen.queryByTestId('payment-fields')).toBeNull();
  const cancels = () => requests.filter(body => body.cancelAction);
  await act(async () => { await vi.advanceTimersByTimeAsync(89999); });
  expect(cancels()).toHaveLength(0);
  expect(requests.filter(body => !body.expireOnly)).toHaveLength(1);
  if (source === 'back') await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  else await act(async () => fireEvent.click(restart));
  expect(cancels()).toEqual([expect.objectContaining({ clientSecret: pair.clientSecret, expireOnly: true })]);
  expect(screen.queryByTestId('payment-fields')).toBeNull();
  await act(async () => close());
  expect(screen.getByTestId('payment-fields')).toBeTruthy();
  expect(requests.filter(body => !body.expireOnly)).toHaveLength(2);
  if (source === 'lost') expect(screen.getByRole('alert').textContent).toBe('Authentication was cancelled.');
});

it.each([true, false])('forgets a refused binding while checking a payment (free checkout %s)', async free => {
  const product = { id: crypto.randomUUID(), slug: crypto.randomUUID(), name: 'Course', price: 100, currency: 'USD' } as Product;
  const key = 'sellf:checkout-session:' + product.slug;
  window.sessionStorage.setItem(key, JSON.stringify({ clientSecret: 'cs_test_old_secret_value', bindingToken: 'binding', userId: null }));
  if (free) mocks.coupon = { code: 'FREE', discount_type: 'percentage', discount_value: 100 };
  mocks.fetch.mockImplementation(async (_, init) => {
    const body = JSON.parse(init.body);
    if (body.expireOnly) return new Response(null, { status: 403 });
    return body.clientSecret ? Response.json({ code: 'CHECKOUT_PAYMENT_PENDING' }, { status: 409 })
      : Response.json({ clientSecret: 'cs_test_new_secret_value', bindingToken: 'fresh' });
  });
  vi.stubGlobal('fetch', mocks.fetch);
  vi.useFakeTimers();
  await act(async () => { render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false }))); });
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(window.sessionStorage.getItem(key) ?? '').not.toContain('cs_test_old');
  expect(screen.getByTestId(free ? 'free-access-view' : 'payment-fields')).toBeTruthy();
});

it('shows the reason after a declined confirmation returns to checkout', async () => {
  const product = { id: crypto.randomUUID(), slug: crypto.randomUUID(), name: 'Course', price: 100, currency: 'USD' } as Product;
  mocks.fetch.mockImplementation(async (url, init) => url === '/api/update-payment-metadata' || JSON.parse(init.body).expireOnly
    ? Response.json({ success: true }) : Response.json({ clientSecret: 'cs_test_bank_secret_value', bindingToken: 'binding' }));
  mocks.confirm.mockResolvedValueOnce({ type: 'error', error: { code: null, message: 'Authentication was cancelled.' } });
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false })));
  await screen.findByTestId('payment-fields');
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: product.slug + '@example.com' } });
  vi.useFakeTimers();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Pay/ })));
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(screen.getByTestId('payment-fields')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('Authentication was cancelled.');
});

it('forgets a finished session before redirecting even when the receipt is skipped', async () => {
  const product = { id: crypto.randomUUID(), slug: crypto.randomUUID(), name: 'Course', price: 100, currency: 'USD' } as Product;
  const key = 'sellf:checkout-session:' + product.slug;
  window.sessionStorage.setItem(key, JSON.stringify({ clientSecret: 'cs_test_old_secret_value', bindingToken: 'binding', userId: null }));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'CHECKOUT_PAYMENT_PAID' }, { status: 409 })));
  let saved: string | null = 'not redirected';
  const redirect = vi.spyOn(window.location, 'replace').mockImplementation(() => { saved = window.sessionStorage.getItem(key); });
  try {
    await act(async () => { render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
      React.createElement(PaidProductForm, { product, collectTermsOfService: false }))); });
    expect(redirect).toHaveBeenCalledOnce();
    expect(saved).toBeNull();
  } finally { redirect.mockRestore(); }
});

it.each(['processing', 'restart'])('keeps waiting through %s when there is no confirmed closure', async mode => {
  const product = { id: crypto.randomUUID(), slug: crypto.randomUUID(), name: 'Course', price: 100, currency: 'USD' } as Product;
  const key = 'sellf:checkout-session:' + product.slug;
  window.sessionStorage.setItem(key, JSON.stringify({ clientSecret: 'cs_test_bank_secret_value', bindingToken: 'binding', userId: null }));
  const requests: Record<string, unknown>[] = [];
  mocks.fetch.mockImplementation(async (_, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    if (requests.length === 1) return Response.json({ code: 'CHECKOUT_PAYMENT_ACTION' }, { status: 409 });
    if (body.cancelAction) return Response.json({}, { status: 503 });
    return Response.json({ code: 'CHECKOUT_PAYMENT_PENDING' }, { status: 409 });
  });
  vi.stubGlobal('fetch', mocks.fetch);
  vi.useFakeTimers();
  await act(async () => { render(React.createElement(NextIntlClientProvider, { locale: 'pl', messages: pl },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false }))); });
  const button = screen.getByRole('button', { name: 'Zacznij od nowa' });
  if (mode === 'restart') fireEvent.click(button);
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(screen.queryByRole('button', { name: 'Zacznij od nowa' })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(92000); });
  expect(requests.length).toBeGreaterThan(2);
  expect(requests.slice(1).every(body => body.expireOnly && !!body.cancelAction === (mode === 'restart'))).toBe(true);
  expect(screen.queryByTestId('payment-fields')).toBeNull();
  expect(window.sessionStorage.getItem(key)).toContain('cs_test_bank');
});

it.each(['declined', 'start over', 'timeout'])('explains why the form is back after a reload only when the bank refused (%s)', async end => {
  const product = { id: crypto.randomUUID(), slug: crypto.randomUUID(), name: 'Course', price: 100, currency: 'USD' } as Product;
  window.sessionStorage.setItem('sellf:checkout-session:' + product.slug,
    JSON.stringify({ clientSecret: 'cs_test_bank_secret_value', bindingToken: 'binding', userId: null }));
  let checks = 0;
  mocks.fetch.mockImplementation(async (_, init) => {
    const body = JSON.parse(init.body);
    if (!body.expireOnly) return checks++ ? Response.json({}, { status: 503 }) : Response.json({ code: 'CHECKOUT_PAYMENT_ACTION' }, { status: 409 });
    return end === 'declined' || body.cancelAction ? Response.json({ success: true }) : Response.json({ code: 'CHECKOUT_PAYMENT_ACTION' }, { status: 409 });
  });
  vi.stubGlobal('fetch', mocks.fetch);
  vi.useFakeTimers();
  await act(async () => { render(React.createElement(NextIntlClientProvider, { locale: 'pl', messages: pl },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false }))); });
  const button = screen.getByRole('button', { name: 'Zacznij od nowa' });
  if (end === 'start over') fireEvent.click(button);
  await act(async () => { await vi.advanceTimersByTimeAsync(end === 'timeout' ? 130_000 : 3000); });
  expect(screen.queryByText('Sprawdzamy płatność')).toBeNull();
  expect(!!screen.queryByText(pl.paymentStatus.paymentDeclined)).toBe(end === 'declined');
});

it('retries the same event session after returning from the bank and a 503 without canceling approval', async () => {
  const product = { id: crypto.randomUUID(), slug: crypto.randomUUID(), name: 'Workshop', price: 49, currency: 'PLN', event_mode: true } as Product;
  const session = { id: crypto.randomUUID(), title: 'Workshop', startsAt: '2099-01-01T12:00:00Z', timezone: 'UTC', currentTier: { price: 49 } };
  const pair = { clientSecret: 'cs_test_event_secret_value', bindingToken: 'binding', checkoutSessionId: 'cs_test_event' };
  const requests: Record<string, unknown>[] = [];
  mocks.search = 'email=' + product.slug + '@example.com';
  mocks.fetch.mockImplementation(async (url, init) => {
    if (url.includes('/availability')) return Response.json({ sessions: [session] });
    if (url === '/api/update-payment-metadata') return Response.json({ success: true });
    const body = JSON.parse(init.body);
    requests.push(body);
    if (!body.clientSecret) return Response.json(pair);
    if (body.expireOnly) return Response.json({}, { status: 503 });
    return Response.json({ code: 'CHECKOUT_PAYMENT_ACTION' }, { status: 409 });
  });
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.confirm.mockReturnValueOnce(new Promise(() => {}));
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false })));
  await screen.findByTestId('payment-fields');
  fireEvent.click(screen.getByRole('button', { name: /Pay/ }));
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
  await act(async () => { window.dispatchEvent(new Event('pagehide')); });
  await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
  fireEvent.click(await screen.findByRole('button', { name: 'Choose a session' }));
  await screen.findByRole('button', { name: 'Start over' });
  expect(requests.at(-1)).toMatchObject({ clientSecret: pair.clientSecret, sessionId: session.id });
  expect(requests.some(body => body.cancelAction)).toBe(false);
});

function renderApproval(locale: 'en' | 'pl') {
  const attempt = { userId: null, clientSecret: 'cs_test_bank_secret_value', bindingToken: 'binding', code: 'CHECKOUT_PAYMENT_ACTION' };
  const onClosed = vi.fn();
  vi.useFakeTimers();
  vi.stubGlobal('fetch', mocks.fetch);
  render(React.createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en },
    React.createElement(PaymentCheck, { productId: crypto.randomUUID(), slug: crypto.randomUUID(), attempt, onClosed })));
  return onClosed;
}

it.each(['ACTION', 'PENDING'])('checks a resumed tab before acting on a fresh %s response', async code => {
  const cancels: boolean[] = [];
  let respond!: (response: Response) => void;
  mocks.fetch.mockImplementation((_, init) => {
    cancels.push(!!JSON.parse(init.body).cancelAction);
    return new Promise<Response>(resolve => { respond = resolve; });
  });
  renderApproval('en');
  vi.setSystemTime(Date.now() + 300_000);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(cancels).toEqual([false]);
  await act(async () => { vi.advanceTimersByTime(91_000); });
  expect(cancels).toEqual([false]);
  await act(async () => respond(Response.json({ code: 'CHECKOUT_PAYMENT_' + code }, { status: 409 })));
  expect(cancels).toEqual(code === 'ACTION' ? [false, true] : [false]);
});

it.each([
  ['en', 'We’re canceling your previous payment attempt. This may take a moment.'],
  ['pl', 'Anulujemy poprzednią próbę płatności. To może chwilę potrwać.'],
] as const)('reports cancellation through a temporary outage in %s', async (locale, message) => {
  let offline = true;
  mocks.fetch.mockImplementation(async () => offline ? Response.json({}, { status: 503 }) : Response.json({ success: true }));
  const closed = renderApproval(locale);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('status').textContent).toContain(message);
  await act(async () => { await vi.advanceTimersByTimeAsync(600_000); });
  expect(screen.getByRole('status').textContent).toContain(message);
  expect(closed).not.toHaveBeenCalled();
  offline = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(closed).toHaveBeenCalledOnce();
});
