// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import PaidProductForm from '@/app/[locale]/checkout/[slug]/components/PaidProductForm';
import en from '@/messages/en.json';

const state = vi.hoisted(() => ({ user: null as null | { email: string }, ready: true, verifying: false, coupon: null as null | { code: string; discount_type: string; discount_value: number }, mounts: 0, updates: 0, process: null as null | ((value: boolean) => void), deadline: undefined as number | undefined, delayRefresh: false, finishRefresh: null as null | (() => void), confirm: null as null | ((value: boolean) => void), restart: null as null | (() => Promise<void>), fieldErrors: undefined as undefined | Record<string, string>, refuseFields: null as null | ((errors: Record<string, string>) => void) }));
const params = new URLSearchParams('email=buyer@example.com');
vi.mock('next/navigation', () => ({ useSearchParams: () => params, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: state.user, isAdmin: false, loading: false }) }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ stripePublishableKey: 'pk_test_fixture' }) }));
vi.mock('@/components/providers/theme-provider', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
vi.mock('@/lib/stripe/client', () => ({ getStripeClient: () => 'stripe' }));
vi.mock('@/hooks/useOrderBumps', () => ({ useOrderBumps: () => ({ orderBumps: [] }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn() }) }));
vi.mock('@/hooks/useCartTracking', () => ({ useCartTracking: () => {} }));
vi.mock('@/hooks/useOto', () => ({ useOto: () => ({}) }));
vi.mock('@/hooks/useFreeAccess', () => ({ useFreeAccess: () => ({}) }));
vi.mock('@/hooks/useCheckoutRedirect', () => ({ useCheckoutRedirect: () => ({}) }));
vi.mock('@/hooks/useInvoiceData', () => ({ useInvoiceData: () => ({ fullName: 'Buyer' }) }));
vi.mock('@/hooks/useCoupon', () => ({ useCoupon: () => ({ appliedCoupon: state.coupon, isVerifyingCoupon: state.verifying, showCouponInput: false }) }));
vi.mock('@/app/[locale]/checkout/[slug]/components/ProductShowcase', () => ({ default: ({ saleSoldOut }: { saleSoldOut?: boolean }) => saleSoldOut ? null : React.createElement('div', null, 'Lowest price row') }));
vi.mock('@/lib/orders/transfer-public', () => ({ getTransferAvailability: async () => ({ enabled: true, dueDays: 14, reservationHours: null, accessOnPlacement: false }) }));
vi.mock('@/components/checkout/BankTransferForm', () => ({ default: ({ onPriceChange }: { onPriceChange(price: number): void }) => React.createElement(React.Fragment, null,
  [100, 60].map(price => React.createElement('button', { key: price, onClick: () => onPriceChange(price) }, `Server price ${price}`))) }));
vi.mock('@/app/[locale]/checkout/[slug]/components/PwywSection', () => ({ default: () => null }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({ CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => {
  React.useEffect(() => { state.mounts++; }, []); return children;
} }));
vi.mock('@/app/[locale]/checkout/[slug]/components/CustomPaymentForm', () => ({ default: ({ customFieldErrors, onCustomFieldErrorsChange, renderInSession, quantityInvalid, onRegisterServerUpdate, onProcessingChange, sessionDeadline, onConfirmationChange, onSessionExpired }: { customFieldErrors?: Record<string, string>; onCustomFieldErrorsChange(errors: Record<string, string>): void; renderInSession(stripeFields: React.ReactNode): React.ReactNode; quantityInvalid: boolean; onConfirmationChange(value: boolean): void; onSessionExpired(): Promise<void>; sessionDeadline?: number; onProcessingChange(value: boolean): void; onRegisterServerUpdate(runner: (update: () => Promise<unknown>) => Promise<void>): void }) => {
  React.useEffect(() => { if (!state.ready) return; onRegisterServerUpdate(async update => { state.updates++; await update(); if (state.delayRefresh) await new Promise<void>(resolve => { state.finishRefresh = resolve; }); }); }, [onRegisterServerUpdate, state.ready]);
  state.process = onProcessingChange;
  state.deadline = sessionDeadline;
  state.confirm = onConfirmationChange;
  state.restart = onSessionExpired;
  state.fieldErrors = customFieldErrors;
  state.refuseFields = onCustomFieldErrorsChange;
  return renderInSession(React.createElement('input', { 'aria-label': 'Card', disabled: quantityInvalid }));
} }));
afterEach(() => { cleanup(); state.user = null; vi.unstubAllGlobals(); state.ready = true; state.verifying = false; state.coupon = null; state.mounts = 0; state.updates = 0; state.delayRefresh = false; state.finishRefresh = null; });

it('preserves the active session and entered card while checking and applying a coupon', async () => {
  const calls: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string); calls.push(body);
    return Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open', bindingToken: 'binding' });
  }));
  const product = { id: 'product', slug: 'product', name: 'Product', description: '', price: 100, currency: 'PLN', is_active: true };
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view = render(tree());
  const card = await screen.findByLabelText('Card');
  fireEvent.change(card, { target: { value: 'entered card' } });
  state.verifying = true; view.rerender(tree());
  await waitFor(() => expect(calls.some(call => call.expireOnly)).toBe(false));
  expect(screen.getByLabelText('Card')).toBe(card);
  expect((card as HTMLInputElement).disabled).toBe(true);
  state.ready = true; state.verifying = false; state.coupon = { code: 'QUARTER', discount_type: 'percentage', discount_value: 25 }; view.rerender(tree());
  await waitFor(() => expect(calls.some(call => call.couponCode === 'QUARTER')).toBe(true));
  expect(calls.at(-1)?.clientSecret).toBe('cs_test_open_secret_value');
  expect(screen.getByLabelText('Card')).toBe(card);
  expect((card as HTMLInputElement).value).toBe('entered card');
  expect(state.mounts).toBe(1);
  expect(state.updates).toBe(1);
});

it('locks cart controls and pauses updates throughout payment processing', async () => {
  const fetch = vi.fn(async () => Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open' }));
  vi.stubGlobal('fetch', fetch);
  const product = { id: 'product', slug: 'product', name: 'Product', price: 100, currency: 'PLN', is_active: true, checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'] }, { id: 'quantity', min: 1, max: 5, mode: 'checkout' }] } };
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view = render(tree());
  await screen.findByLabelText('Card');
  act(() => state.process!(true));
  expect(view.container.querySelector('#checkoutQuantity')!.closest('fieldset')?.disabled).toBe(true);
  state.coupon = { code: 'QUARTER', discount_type: 'percentage', discount_value: 25 }; view.rerender(tree());
  await act(async () => { await Promise.resolve(); });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('keeps the reason beside a field the server refused once the payment attempt ends', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open' })));
  const product = { id: 'product', slug: 'product', name: 'Product', price: 100, currency: 'PLN', is_active: true };
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>)));
  await screen.findByLabelText('Card');
  act(() => state.process!(true));
  act(() => { state.refuseFields!({ _sellf_license_domain: 'shared_domain' }); state.process!(false); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(state.fieldErrors).toEqual({ _sellf_license_domain: 'shared_domain' });
});

it('bounds retries and stalled responses within the Stripe update timeout', async () => {
  let updateSignal: AbortSignal | undefined;
  let attempts = 0;
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    if (body.expireOnly) return Response.json({ success: true });
    if (!body.clientSecret) return Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open' });
    updateSignal = init.signal as AbortSignal;
    if (++attempts === 1) return Response.json({ code: 'CHECKOUT_UPDATE_IN_PROGRESS' }, { status: 409 });
    return new Promise<Response>((_resolve, reject) => updateSignal?.addEventListener('abort', () => reject(updateSignal!.reason), { once: true }));
  });
  vi.stubGlobal('fetch', fetch);
  const product = { id: 'product', slug: 'product', name: 'Product', price: 100, currency: 'PLN', is_active: true };
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view = render(tree());
  await screen.findByLabelText('Card');
  vi.useFakeTimers();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('Update timed out', 'TimeoutError')), ms);
    return controller.signal;
  });
  try {
    state.coupon = { code: 'QUARTER', discount_type: 'percentage', discount_value: 25 };
    view.rerender(tree());
    await act(async () => { await Promise.resolve(); });
    expect(updateSignal).toBeInstanceOf(AbortSignal);
    expect(timeout.mock.calls[0][0]).toBeLessThan(20000);
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(updateSignal?.aborted).toBe(true);
    expect(attempts).toBe(2);
    expect(timeout.mock.calls.every(([ms]) => ms === 15000)).toBe(true);
  } finally { vi.useRealTimers(); timeout.mockRestore(); }
});

it('counts remaining lifetime from response receipt while Stripe refresh is pending', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open', expiresInSeconds: 1800 })));
  const product = { id: 'product', slug: 'product', name: 'Product', price: 100, currency: 'PLN', is_active: true };
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
  try {
    const view = render(tree());
    await screen.findByLabelText('Card');
    state.delayRefresh = true;
    state.coupon = { code: 'QUARTER', discount_type: 'percentage', discount_value: 25 }; view.rerender(tree());
    await waitFor(() => expect(state.finishRefresh).not.toBeNull());
    clock.mockReturnValue(11000);
    await act(async () => { state.finishRefresh!(); });
    expect(state.deadline).toBe(1801000);
  } finally { clock.mockRestore(); }
});

it('retires a fresh unpaid session on pagehide after restarting an earlier confirmation', async () => {
  const calls: Array<Record<string, unknown>> = [];
  let opened = 0;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string); calls.push(body);
    if (body.expireOnly) return Response.json({ success: true });
    opened++;
    return Response.json({ clientSecret: `cs_test_${opened}_secret_value`, checkoutSessionId: `cs_test_${opened}` });
  }));
  const product = { id: 'product', slug: 'product', name: 'Product', price: 100, currency: 'PLN', is_active: true };
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>)));
  await screen.findByLabelText('Card');
  act(() => state.confirm!(true));
  await act(async () => { await state.restart!(); });
  await waitFor(() => expect(opened).toBe(2));
  act(() => window.dispatchEvent(new Event('pagehide')));
  await waitFor(() => expect(calls.some(body => body.expireOnly && body.clientSecret === 'cs_test_2_secret_value')).toBe(true));
});

it('waits for the mounted Stripe form before applying a cart update', async () => {
  state.ready = false;
  const fetch = vi.fn(async () => Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open', bindingToken: 'binding' }));
  vi.stubGlobal('fetch', fetch);
  const product = { id: 'product', slug: 'product', name: 'Product', price: 100, currency: 'PLN', is_active: true };
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view = render(tree());
  await screen.findByLabelText('Card');
  expect(fetch).toHaveBeenCalledOnce();
  state.coupon = { code: 'QUARTER', discount_type: 'percentage', discount_value: 25 };
  view.rerender(tree());
  await act(async () => {});
  expect(fetch).toHaveBeenCalledOnce();
  expect((screen.getByLabelText('Card') as HTMLInputElement).disabled).toBe(true);
  state.ready = true;
  view.rerender(tree());
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(state.updates).toBe(1);
  await waitFor(() => expect((screen.getByLabelText('Card') as HTMLInputElement).disabled).toBe(false));
  expect(state.mounts).toBe(1);
});

it('keeps a departed checkout retired when Stripe finishes loading', async () => {
  state.ready = false;
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open', bindingToken: 'binding' }));
  vi.stubGlobal('fetch', fetch);
  const product = { id: 'product', slug: 'product', name: 'Product', price: 100, currency: 'PLN', is_active: true };
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view = render(tree());
  await screen.findByLabelText('Card');
  act(() => window.dispatchEvent(new Event('pagehide')));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  state.ready = true;
  view.rerender(tree());
  await act(async () => {});
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetch.mock.calls[1][1].body as string)).toMatchObject({ expireOnly: true });
});

it('keeps card input unavailable when an in-flight cart returns to its original selection',async()=>{
  let release!:(value:Response)=>void; const started=vi.fn();
  vi.stubGlobal('fetch',vi.fn((_url:string,init:RequestInit)=>{
    const body=JSON.parse(init.body as string);
    if(body.couponCode==='QUARTER'){started();return new Promise<Response>(resolve=>{release=resolve;});}
    return Promise.resolve(Response.json({clientSecret:'cs_test_open_secret_value',checkoutSessionId:'cs_test_open'}));
  }));
  const product={id:'product',slug:'product',name:'Product',price:100,currency:'PLN',is_active:true};
  const tree=()=>React.createElement(NextIntlClientProvider,{locale:'en',messages:en},React.createElement(PaidProductForm,{product,collectTermsOfService:false} as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view=render(tree());const card=await screen.findByLabelText('Card') as HTMLInputElement;
  await waitFor(()=>expect(card.disabled).toBe(false));
  state.coupon={code:'QUARTER',discount_type:'percentage',discount_value:25};view.rerender(tree());
  await waitFor(()=>expect(started).toHaveBeenCalled());
  state.coupon=null;view.rerender(tree());
  expect(card.disabled).toBe(true);
  await act(async()=>{release(Response.json({clientSecret:'cs_test_open_secret_value',checkoutSessionId:'cs_test_open'}));});
  await waitFor(()=>expect(card.disabled).toBe(false));
});


it('recovers from a hanging expiration after 15 seconds with checkout feedback', async () => {
  let expirationSignal: AbortSignal | null | undefined;
  vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => {
    if (!JSON.parse(init.body as string).expireOnly) return Promise.resolve(Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open' }));
    expirationSignal ??= init.signal;
    return new Promise<Response>((_resolve, reject) => expirationSignal?.addEventListener('abort', () => reject(expirationSignal!.reason), { once: true }));
  }));
  const product = { id: 'product', slug: 'product', name: 'Product', price: 100, currency: 'PLN', is_active: true };
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>)));
  await screen.findByLabelText('Card');
  vi.useFakeTimers();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), ms);
    return controller.signal;
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    let recovered = false;
    act(() => { void state.restart!().then(() => { recovered = true; }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(14999); });
    expect(recovered).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(recovered).toBe(true);
    expect(expirationSignal?.aborted).toBe(true);
    expect(screen.getByText(en.checkout.createSessionError)).toBeTruthy();
    expect(screen.queryByLabelText('Card')).toBeNull();
  } finally { vi.useRealTimers(); timeout.mockRestore(); log.mockRestore(); }
});

it('refreshes the session with the account email after signing in over a link address', async () => {
  const calls: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string); calls.push(body);
    return Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open', bindingToken: 'binding' });
  }));
  const product = { id: 'product', slug: 'product', name: 'Product', description: '', price: 100, currency: 'PLN', is_active: true };
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view = render(tree());
  await screen.findByLabelText('Card');
  expect(calls[0].email).toBe('buyer@example.com');
  state.user = { email: 'account@example.com' };
  view.rerender(tree());
  await waitFor(() => expect(calls.at(-1)?.email).toBe('account@example.com'));
});

it('closes a checkout still loading its card fields and opens only the last paid selection', async () => {
  state.ready = false;
  const calls: Array<Record<string, unknown>> = [];
  let finish!: () => void;
  const closing = new Promise<void>(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    calls.push(body);
    if (body.expireOnly) await closing;
    return Response.json({ clientSecret: `cs_test_${calls.length}_secret_value`, checkoutSessionId: `cs_test_${calls.length}`, bindingToken: 'binding' });
  }));
  const product = { id: 'loading', slug: 'loading', name: 'Course', price: 100, currency: 'PLN', is_active: true };
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm,
    { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view = render(tree());
  await screen.findByLabelText('Card');
  state.coupon = { code: 'FREE', discount_type: 'percentage', discount_value: 100 };
  view.rerender(tree());
  expect(calls[1]).toMatchObject({ expireOnly: true, checkoutSessionId: 'cs_test_1' });
  state.coupon = null;
  view.rerender(tree());
  state.coupon = { code: 'HALF', discount_type: 'percentage', discount_value: 50 };
  view.rerender(tree());
  expect(screen.queryByLabelText('Card')).toBeNull();
  await act(async () => finish());
  expect(calls).toHaveLength(3);
  expect(calls[2]).toMatchObject({ couponCode: 'HALF', ownSession: { bindingToken: 'binding' } });
  expect(calls[2]).not.toHaveProperty('clientSecret');
  expect(screen.getByLabelText('Card')).toBeTruthy();
});

it('hides the lowest-price row on a bank transfer only once the server returns the regular price', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open' })));
  const product = { id: 'sale', slug: 'sale', name: 'Course', price: 100, sale_price: 50, currency: 'PLN', is_active: true,
    checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] } };
  const { container } = render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm,
    { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>)));
  await waitFor(() => expect(container.querySelector('input[value="transfer"]')).not.toBeNull());
  fireEvent.click(container.querySelector('input[value="transfer"]')!);
  fireEvent.click(await screen.findByText('Server price 60'));
  expect(screen.queryByText('Lowest price row')).not.toBeNull();
  fireEvent.click(screen.getByText('Server price 100'));
  expect(screen.queryByText('Lowest price row')).toBeNull();
  fireEvent.click(container.querySelector('input[value="online"]')!);
  expect(screen.queryByText('Lowest price row')).not.toBeNull();
});

it('keeps the entered card while a quantity is being retyped, also during a cart update', async () => {
  const calls: Array<Record<string, unknown>> = [];
  let answer: (() => void) | undefined;
  const reply = () => Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open', bindingToken: 'binding' });
  vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string); calls.push(body);
    if (body.quantity === 3) return new Promise<Response>(resolve => { answer = () => resolve(reply()); });
    return Promise.resolve(reply());
  }));
  const product = { id: 'retype', slug: 'retype', name: 'Course', price: 100, currency: 'PLN', is_active: true,
    checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'] }, { id: 'quantity', min: 1, max: 5, mode: 'checkout' }] } };
  const { container } = render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm,
    { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>)));
  const card = await screen.findByLabelText('Card') as HTMLInputElement;
  fireEvent.change(card, { target: { value: 'entered card' } });
  const quantity = container.querySelector('#checkoutQuantity')!;
  fireEvent.change(quantity, { target: { value: '3' } });
  await waitFor(() => expect(answer).toBeDefined());
  fireEvent.change(quantity, { target: { value: '' } });
  expect(screen.getByLabelText('Card')).toBe(card);
  expect(card.disabled).toBe(true);
  fireEvent.change(quantity, { target: { value: '2' } });
  await act(async () => answer!());
  await waitFor(() => expect(calls.at(-1)?.quantity).toBe(2));
  await waitFor(() => expect(card.disabled).toBe(false));
  expect(screen.getByLabelText('Card')).toBe(card);
  expect(card.value).toBe('entered card');
  expect(calls.some(call => call.expireOnly)).toBe(false);
  fireEvent.change(quantity, { target: { value: 'abc' } });
  await waitFor(() => expect(calls.some(call => call.expireOnly)).toBe(true));
  expect(screen.getByLabelText('Card')).toBe(card);
  expect(card.disabled).toBe(true);
});

it('keeps the paid cart when a coupon arrives while the payment is being confirmed', async () => {
  const calls: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(init.body as string));
    return Response.json({ clientSecret: 'cs_test_open_secret_value', checkoutSessionId: 'cs_test_open', bindingToken: 'binding' });
  }));
  const product = { id: 'late-coupon', slug: 'late-coupon', name: 'Course', price: 100, currency: 'PLN', is_active: true };
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(PaidProductForm,
    { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view = render(tree());
  const card = await screen.findByLabelText('Card');
  act(() => state.process!(true));
  state.coupon = { code: 'FREE', discount_type: 'percentage', discount_value: 100 };
  view.rerender(tree());
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByLabelText('Card')).toBe(card);
  expect(calls).toHaveLength(1);
  // Refused payment: the coupon now applies and the unpaid session closes.
  act(() => state.process!(false));
  await waitFor(() => expect(calls.some(call => call.expireOnly)).toBe(true));
  expect(screen.queryByLabelText('Card')).toBeNull();
});
