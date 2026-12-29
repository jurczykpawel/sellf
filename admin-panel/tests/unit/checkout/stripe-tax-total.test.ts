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
  React.createElement(NextIntlClientProvider, { locale: 'pl', messages: pl, timeZone: 'UTC' },
    React.createElement(PaymentForm, {
      product: { id: 'course', currency: 'PLN', product_type: subscription ? 'subscription' : 'one_time', billing_interval: 'month', billing_interval_count: 1 },
      trialDays: trial ? 7 : null, invoice: { fullName: 'Jan Kowalski', country }, taxMode: 'stripe_tax',
      email: 'buyer@example.com', clientSecret: 'cs_test_form_secret_x', bindingToken: 'binding',
      onEmailChange: vi.fn(), profileForm: { errors: [], validate: () => true },
      pricing: { totalPayable: 200, basePrice: 200 }, ...extras,
    } as unknown as React.ComponentProps<typeof PaymentForm>));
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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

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
