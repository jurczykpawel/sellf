// @vitest-environment happy-dom
/**
 * REG-A U-1: in the B2B cart the "start with the country code" and "each participant needs a
 * different email" messages stayed red after the buyer fixed the fields.
 *
 * @see src/components/checkout/CheckoutProfileFields.tsx
 */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import CheckoutProfileFields, { useCheckoutProfileValues } from '@/components/checkout/CheckoutProfileFields';
import type { CheckoutProfile } from '@/lib/checkout-modules/profile';
import type { UseInvoiceDataReturn } from '@/hooks/useInvoiceData';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const profile: CheckoutProfile = { v: 1, modules: [{ id: 'phone', required: true }, { id: 'quantity', min: 1, max: 5, mode: 'checkout' }, { id: 'participants', required: true, prefill_from_buyer: false }] };
const invoice = { fullName: 'Jan Kowalski', companyName: '', nip: '', address: '', city: '', postalCode: '', country: 'PL' } as UseInvoiceDataReturn;
afterEach(cleanup);
function Harness() {
  const state = useCheckoutProfileValues(profile, invoice, 'jan@example.com', 2);
  return React.createElement(React.Fragment, null,
    React.createElement(CheckoutProfileFields, { profile, state, errors: state.errors, disabled: false }),
    React.createElement('button', { onClick: () => state.validate() }, 'Continue'));
}
const type = (id: string, value: string) => fireEvent.change(document.getElementById(id)!, { target: { value } });

it.each([['en', en], ['pl', pl]] as const)('%s: phone and duplicate-email messages go away once the fields are fixed', (locale, messages) => {
  render(React.createElement(NextIntlClientProvider, { locale, messages }, React.createElement(Harness)));
  const errors = messages.checkout.profile.errors;
  type('phone', '4420 7946 0958');
  for (const [i, email] of [[0, 'anna@example.com'], [1, 'ANNA@example.com']] as const) {
    type(`participants.${i}.first_name`, 'Anna'); type(`participants.${i}.last_name`, 'Nowak'); type(`participants.${i}.email`, email);
  }
  fireEvent.click(screen.getByText('Continue'));
  expect(screen.getByText(errors.phone_country_code)).toBeTruthy();
  expect(screen.getByText(errors.duplicate_email)).toBeTruthy();

  type('phone', '+44 20 7946 0958');
  expect(screen.queryByText(errors.phone_country_code)).toBeNull();
  expect(document.getElementById('phone')!.getAttribute('aria-invalid')).toBe('false');
  expect(screen.getByText(errors.duplicate_email)).toBeTruthy();

  type('participants.1.email', 'piotr@example.com');
  expect(screen.queryByText(errors.duplicate_email)).toBeNull();
  expect(document.getElementById('participants.1.email')!.getAttribute('aria-invalid')).toBe('false');
});

it('fixing one field keeps the cursor there; the next submit moves it to the first field left to fix', () => {
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(Harness)));
  const focused = () => document.activeElement?.id;
  fireEvent.click(screen.getByText('Continue'));
  expect(focused()).toBe('phone');
  document.getElementById('participants.0.last_name')!.focus();
  type('participants.0.last_name', 'N');
  expect(focused()).toBe('participants.0.last_name');
  fireEvent.click(screen.getByText('Continue'));
  expect(focused()).toBe('phone');
});
