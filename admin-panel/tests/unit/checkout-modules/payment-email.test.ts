// @vitest-environment happy-dom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import CustomPaymentForm from '../components/payment-form-fixture';
import type { ComponentProps } from 'react';
import en from '@/messages/en.json';
vi.mock('@stripe/react-stripe-js/checkout', () => ({ PaymentElement: () => null, useCheckoutElements: () => ({ type: 'loading' }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn() }) }));
vi.mock('@/components/DemoCheckoutNotice', () => ({ default: () => null }));
vi.mock('@/components/checkout/CheckoutProfileFields', () => ({ default: () => null }));
vi.mock('@/components/checkout/InvoiceSection', () => ({ default: () => null }));
afterEach(cleanup);
const show = (hasProfile: boolean, signedIn: boolean) => {
  const props = { product: { price: 10, currency: 'PLN', checkout_profile: hasProfile ? { v: 1, modules: [{ id: 'buyer', types: ['person'] }] } : null }, email: 'buyer@example.com', accountEmail: signedIn ? 'buyer@example.com' : undefined, invoice: { fullName: '' }, profileForm: { errors: [] }, pricing: {}, onEmailChange: vi.fn(), collectTermsOfService: false } as unknown as ComponentProps<typeof CustomPaymentForm>;
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(CustomPaymentForm, props)));
};
it('a signed-in buyer with a profile sees the account address as text', () => {
  show(true, true);
  expect(screen.queryByRole('textbox', { name: 'Email' })).toBeNull();
  expect(screen.getByText('buyer@example.com')).toBeTruthy();
});
it.each([true, false])('a guest keeps an editable field with the address in it (profile: %s)', hasProfile => {
  show(hasProfile, false);
  expect(screen.getByRole('textbox', { name: 'Email' })).toHaveProperty('value', 'buyer@example.com');
});
it('a signed-in buyer without a profile sees the account address as text', () => {
  show(false, true);
  expect(screen.queryByRole('textbox', { name: 'Email' })).toBeNull();
  expect(screen.getByText('buyer@example.com')).toBeTruthy();
});
