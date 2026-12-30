// @vitest-environment happy-dom
import React from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import pl from '@/messages/pl.json';
import PaymentForm from '../components/payment-form-fixture';

const checkout = vi.hoisted(() => ({
  confirm: vi.fn(), updateBillingAddress: vi.fn(), updateTaxIdInfo: vi.fn(), updateEmail: vi.fn(),
}));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  useCheckoutElements: () => ({ type: 'success', checkout }),
  PaymentElement: ({ onReady }: { onReady(): void }) => { React.useEffect(onReady, [onReady]); return null; },
}));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn() }) }));
vi.mock('@/components/DemoCheckoutNotice', () => ({ default: () => null }));

const amount = (minorUnitsAmount: number) => ({ minorUnitsAmount });
const summary = (gross: number, tax: number) => ({ total: amount(gross), taxExclusive: amount(tax), taxInclusive: amount(0) });
const result = (gross: number, trial = false) => ({
  type: 'success', session: { currency: 'pln', total: trial ? summary(0, 0) : summary(gross, gross - 20000),
    recurring: trial ? { dueNext: summary(gross, gross - 20000) } : null },
});
const tree = (country: string, subscription = false, trial = false, extras = {}) =>
  React.createElement(NextIntlClientProvider, { locale: 'pl', messages: pl, timeZone: 'UTC',
    children: React.createElement(PaymentForm, {
      product: { id: 'course', currency: 'PLN', product_type: subscription ? 'subscription' : 'one_time', billing_interval: 'month', billing_interval_count: 1 },
      trialDays: trial ? 7 : null, invoice: { fullName: 'Jan Kowalski', country }, taxMode: 'stripe_tax',
      email: 'buyer@example.com', clientSecret: 'cs_test_form_secret_x', bindingToken: 'binding',
      onEmailChange: vi.fn(), profileForm: { errors: [], validate: () => true },
      pricing: { totalPayable: 200, basePrice: 200 }, ...extras,
    } as unknown as React.ComponentProps<typeof PaymentForm>),
  });
const button = () => document.querySelector<HTMLButtonElement>('button[type=submit]')!;
const ready = (gross: number, trial = false) => waitFor(() => {
  expect(button().disabled).toBe(false);
  expect((trial ? document.querySelector('[data-testid=trial-terms]') : button())?.textContent).toContain(gross + ',00');
});
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, taxId: null })));
  checkout.updateEmail.mockResolvedValue({ type: 'success' });
  checkout.confirm.mockResolvedValue({ type: 'success' });
  checkout.updateBillingAddress.mockResolvedValue(result(24600));
  checkout.updateTaxIdInfo.mockResolvedValue(result(24600));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetAllMocks(); });

it.each([[false, false], [true, false], [true, true]])('requires a new click for a revised quote (subscription %s, trial %s)', async (sub, trial) => {
  checkout.updateBillingAddress.mockResolvedValue(result(24600, trial));
  checkout.updateTaxIdInfo.mockResolvedValue(result(24600, trial));
  const view = render(tree('PL', sub, trial));
  await ready(246, trial);
  checkout.updateBillingAddress.mockResolvedValue(result(23800, trial));
  checkout.updateTaxIdInfo.mockResolvedValue(result(23800, trial));
  fireEvent.click(button());
  await ready(238, trial);
  expect(view.getByRole('alert').textContent).toMatch(/kwot/i);
  expect(checkout.confirm).not.toHaveBeenCalled();
  fireEvent.click(button());
  await waitFor(() => expect(checkout.confirm).toHaveBeenCalledOnce());
});

it('waits for the newest country before accepting payment', async () => {
  let reply!: (value: ReturnType<typeof result>) => void;
  checkout.updateBillingAddress.mockReturnValueOnce(new Promise(resolve => { reply = resolve; })).mockResolvedValue(result(23800));
  checkout.updateTaxIdInfo.mockResolvedValue(result(23800));
  const view = render(tree('PL'));
  await waitFor(() => expect(checkout.updateBillingAddress).toHaveBeenCalledOnce());
  view.rerender(tree('DE'));
  expect(button().hasAttribute('data-checkout-pending')).toBe(true);
  fireEvent.submit(button().form!);
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => reply(result(24600)));
  await ready(238);
  expect(checkout.updateBillingAddress).toHaveBeenLastCalledWith(expect.objectContaining({ address: expect.objectContaining({ country: 'DE' }) }));
});

it.each([true, false])('uses only the VAT number returned by the server, including removal at payment (subscription %s)', async subscription => {
  const view = render(tree('PL', subscription));
  await ready(246);
  fireEvent.click(view.getByRole('checkbox', { name: /fakturę na firmę/i }));
  const nip = view.getByLabelText(/NIP lub numer VAT UE/);
  fireEvent.change(nip, { target: { value: 'DE 123456789' } });
  expect(button().disabled).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ taxId: 'DE123456789' }));
  fireEvent.blur(nip);
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  for (const [id, value] of [['companyName', 'Berlin GmbH'], ['address', 'Street 1'], ['postalCode', '10115'], ['city', 'Berlin']])
    fireEvent.change(document.getElementById(id)!, { target: { value } });
  checkout.updateTaxIdInfo.mockResolvedValue(result(20000));
  await waitFor(() => expect(checkout.updateTaxIdInfo).toHaveBeenCalledWith({ taxId: { type: 'eu_vat', value: 'DE123456789' }, businessName: 'Berlin GmbH' }));
  await ready(200);
  checkout.updateBillingAddress.mockResolvedValue(result(23800));
  checkout.updateTaxIdInfo.mockResolvedValue(result(23800));
  fireEvent.click(button());
  await ready(238);
  expect(checkout.updateTaxIdInfo).toHaveBeenLastCalledWith(null);
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('refreshes the same session for another cart and includes tax already in the price', async () => {
  const onTaxQuote = vi.fn();
  const view = render(tree('PL', false, false, { onTaxQuote, cartSignature: 'one' }));
  await ready(246);
  expect(onTaxQuote).toHaveBeenLastCalledWith({ amount: 246, tax: 46 });
  const changed = result(30000);
  changed.session.total.taxExclusive = amount(0);
  changed.session.total.taxInclusive = amount(5610);
  checkout.updateBillingAddress.mockResolvedValue(changed);
  view.rerender(tree('PL', false, false, { onTaxQuote, cartSignature: 'two' }));
  expect(button().disabled).toBe(true);
  await ready(300);
  expect(onTaxQuote).toHaveBeenLastCalledWith({ amount: 300, tax: 56.1 });
});

it('does not confirm an unexpected charge on the first day of a trial', async () => {
  const view = render(tree('PL', true, true));
  await ready(200, true);
  fireEvent.click(button());
  await view.findByRole('alert');
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('leaves local prices alone until submit', async () => {
  render(tree('PL', false, false, { taxMode: 'local' }));
  await ready(200);
  expect(checkout.updateBillingAddress).not.toHaveBeenCalled();
  fireEvent.click(button());
  await waitFor(() => expect(checkout.confirm).toHaveBeenCalledOnce());
  expect(checkout.updateTaxIdInfo).not.toHaveBeenCalled();
});

it('keeps the advertised trial price when Stripe has no next invoice and charges zero today', async () => {
  checkout.updateBillingAddress.mockResolvedValue({ type: 'success', session: { currency: 'pln', total: summary(0, 0), recurring: null } });
  render(tree('PL', true, true));
  await ready(200, true);
  fireEvent.click(button());
  await waitFor(() => expect(checkout.confirm).toHaveBeenCalledOnce());
});

it('does not confirm when Stripe cannot supply the total or reports another currency', async () => {
  render(tree('PL'));
  await ready(246);
  for (const session of [{ currency: 'pln' }, { ...result(24600).session, currency: 'eur' }]) {
    checkout.updateBillingAddress.mockResolvedValue({ type: 'success', session });
    fireEvent.click(button());
    await waitFor(() => expect(button().disabled).toBe(false));
    expect(checkout.confirm).not.toHaveBeenCalled();
  }
});

it('previews the same normalized company name and address that are submitted', async () => {
  vi.mocked(fetch).mockImplementation(async () => Response.json({ taxId: 'DE123456789' }));
  checkout.updateTaxIdInfo.mockResolvedValue(result(20000));
  render(tree('PL', false, false, {
    invoice: { fullName: 'Jan Kowalski', nip: 'DE123456789', companyName: ' Berlin   GmbH ', address: ' Street   1 ',
      postalCode: ' 10115 ', city: ' Berlin ', country: 'DE' },
  }));
  await ready(200);
  expect(checkout.updateBillingAddress).toHaveBeenLastCalledWith(expect.objectContaining({
    address: expect.objectContaining({ country: 'DE', city: 'Berlin', line1: 'Street 1', postal_code: '10115' }),
  }));
  expect(checkout.updateTaxIdInfo).toHaveBeenLastCalledWith(expect.objectContaining({ businessName: 'Berlin GmbH' }));
});

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const irish = { invoice: { fullName: 'Jan Kowalski', nip: 'IE1+23456W', companyName: 'Dublin Ltd',
  address: 'Street 1', postalCode: 'D02 X285', city: 'Dublin', country: 'IE' } };

it('serializes previews and never publishes an obsolete country to the summary', async () => {
  vi.useFakeTimers();
  const old = Promise.withResolvers<ReturnType<typeof result>>();
  const onTaxQuote = vi.fn();
  checkout.updateBillingAddress.mockReturnValueOnce(old.promise).mockResolvedValue(result(23800));
  const view = render(tree('PL', false, false, { onTaxQuote }));
  await advance(250);
  view.rerender(tree('DE', false, false, { onTaxQuote }));
  await advance(250);
  expect(checkout.updateBillingAddress).toHaveBeenCalledOnce();
  onTaxQuote.mockClear();
  await act(async () => old.resolve(result(24600)));
  expect(onTaxQuote.mock.calls).toEqual([[{ amount: 238, tax: 38 }]]);
  expect(button().textContent).toContain('238,00');
});

it('does not confirm a matching total for a country changed during Pay', async () => {
  const view = render(tree('PL'));
  await ready(246);
  const old = Promise.withResolvers<ReturnType<typeof result>>();
  checkout.updateBillingAddress.mockReturnValueOnce(old.promise).mockResolvedValue(result(23800));
  fireEvent.click(button());
  await waitFor(() => expect(checkout.updateBillingAddress).toHaveBeenCalledTimes(2));
  view.rerender(tree('DE'));
  await act(async () => old.resolve(result(24600)));
  await ready(238);
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('releases the queue after timeout and ignores the earlier response after retry', async () => {
  vi.useFakeTimers();
  const old = Promise.withResolvers<ReturnType<typeof result>>();
  checkout.updateBillingAddress.mockReturnValueOnce(old.promise).mockResolvedValue(result(23800));
  const view = render(tree('PL'));
  await advance(15250);
  expect(view.getByRole('alert').textContent).toBeTruthy();
  expect(button().disabled).toBe(false);
  view.rerender(tree('DE'));
  await advance(250);
  expect(button().textContent).toContain('238,00');
  await act(async () => old.resolve(result(24600)));
  expect(button().textContent).toContain('238,00');
  expect(view.queryByRole('alert')).toBeNull();
});

it('lets Pay retry a stalled billing update without confirming its late response', async () => {
  render(tree('PL'));
  await ready(246);
  vi.useFakeTimers();
  const old = Promise.withResolvers<ReturnType<typeof result>>();
  checkout.updateBillingAddress.mockReturnValueOnce(old.promise);
  fireEvent.click(button());
  await advance(15001);
  expect(button().disabled).toBe(false);
  expect(checkout.confirm).not.toHaveBeenCalled();
  fireEvent.click(button());
  await advance(1);
  await act(async () => old.resolve(result(24600)));
  expect(checkout.confirm).toHaveBeenCalledOnce();
});

it('clears a declined VAT number and charges the revised total on the next click', async () => {
  vi.mocked(fetch).mockImplementation(async (_, init) => Response.json({
    taxId: JSON.parse(String(init?.body)).omitTaxId ? null : 'IE1+23456W',
  }));
  checkout.updateTaxIdInfo.mockResolvedValueOnce(result(20000))
    .mockResolvedValueOnce({ type: 'error', error: { code: 'invalidTaxId', message: 'Invalid VAT' } });
  const view = render(tree('IE', false, false, irish));
  await ready(200);
  fireEvent.click(button());
  await view.findByRole('alert');
  expect(checkout.updateTaxIdInfo).toHaveBeenLastCalledWith(null);
  await ready(246);
  expect(checkout.confirm).not.toHaveBeenCalled();
  fireEvent.click(button());
  await waitFor(() => expect(checkout.confirm).toHaveBeenCalledOnce());
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body)).omitTaxId).toBe(true);
});

it('keeps Pay stopped when the VAT update loses its connection', async () => {
  vi.mocked(fetch).mockImplementation(async () => Response.json({ taxId: 'IE1+23456W' }));
  const view = render(tree('IE', false, false, irish));
  await ready(246);
  checkout.updateTaxIdInfo.mockResolvedValueOnce({ type: 'error', error: { code: null, message: 'Network' } });
  fireEvent.click(button());
  await view.findByRole('alert');
  expect(checkout.updateTaxIdInfo).not.toHaveBeenCalledWith(null);
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('prices a person buyer of a profile for the account country and leaves saving it to the server', async () => {
  const person = { first_name: 'Jan', last_name: 'Kowalski', email: 'buyer@example.com' };
  const buyer = { type: 'person', ...person };
  render(tree('DE', false, false, {
    product: { id: 'course', currency: 'PLN', checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'] }] } },
    profileForm: { errors: [], validate: () => true, person, buyerType: 'person', values: { buyer } },
  }));
  await ready(246);
  fireEvent.click(button());
  await waitFor(() => expect(checkout.confirm).toHaveBeenCalledOnce());
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body)).moduleValues.buyer).not.toHaveProperty('country');
});

it.each(['updateEmail', 'updateBillingAddress'] as const)('stops Pay on an error from %s', async method => {
  const view = render(tree('PL'));
  await ready(246);
  checkout[method].mockResolvedValueOnce({ type: 'error', error: { code: null, message: 'Network' } });
  fireEvent.click(button());
  expect((await view.findByRole('alert')).textContent).toContain('Network');
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it.each(['PL', 'DE'])('prices %s for a profile without a buyer or country selector', async country => {
  const profile = { v: 1, modules: [{ id: 'quantity', min: 1, max: 5, mode: 'checkout' }] };
  const view = render(tree(country, false, false, {
    product: { id: 'course', currency: 'PLN', checkout_profile: profile },
    invoice: { fullName: '', country }, profileHandled: true,
    profileForm: { errors: [], validate: () => true, person: {}, buyerType: 'person', values: { quantity: 1 } },
  }));
  await ready(246);
  expect(view.queryByLabelText('Kraj zamieszkania')).toBeNull();
  expect(checkout.updateBillingAddress).toHaveBeenLastCalledWith(expect.objectContaining({ address: expect.objectContaining({ country }) }));
  fireEvent.click(button());
  await waitFor(() => expect(checkout.confirm).toHaveBeenCalledOnce());
  const saved = JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body));
  expect(saved).not.toHaveProperty('country');
  expect(saved.moduleValues).toEqual({ quantity: 1 });
  expect(saved.invoice).toBeUndefined();
});

it.each(['preview', 'payment'])('stops waiting for the %s request after 15 seconds', async step => {
  vi.useFakeTimers();
  // happy-dom schedules AbortSignal.timeout on its own clock.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), ms);
    return controller.signal;
  });
  const pending = vi.fn<typeof fetch>((_, init) => new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  }));
  vi.mocked(fetch).mockImplementation(pending);
  const view = render(tree('IE', false, false, step === 'preview' ? irish : {}));
  await advance(250);
  if (step === 'payment') fireEvent.click(button());
  await advance(14900);
  expect(pending).toHaveBeenCalledOnce();
  expect(button().disabled).toBe(true);
  await advance(101);
  expect(view.getByRole('alert').textContent).toBeTruthy();
  expect(button().disabled).toBe(false);
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('ignores a preview error for the previous cart', async () => {
  vi.useFakeTimers();
  const old = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockReturnValueOnce(old.promise);
  const view = render(tree('IE', false, false, irish));
  await advance(250);
  expect(fetch).toHaveBeenCalledOnce();
  view.rerender(tree('IE', false, false, { ...irish, cartSignature: 'changed' }));
  await act(async () => old.reject(new Error('Unavailable')));
  expect(view.queryByRole('alert')).toBeNull();
  expect(button().disabled).toBe(true);
});
