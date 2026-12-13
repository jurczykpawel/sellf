// @vitest-environment happy-dom
/**
 * After "Pay" is refused by a client check, focus moves to the field to fix (REG-rc4-C U2, E1-B11):
 * a too-long full name refused the payment without moving focus, so a keyboard user stayed on the button.
 * @see src/app/[locale]/checkout/[slug]/components/CustomPaymentForm.tsx
 */
import React from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useCheckoutProfileValues } from '@/components/checkout/CheckoutProfileFields';
import CustomPaymentForm from '@/app/[locale]/checkout/[slug]/components/CustomPaymentForm';
import en from '@/messages/en.json';
import type { Product } from '@/types';
import type { PricingResult } from '@/hooks/usePricing';
import type { UseInvoiceDataReturn } from '@/hooks/useInvoiceData';

const stripe = vi.hoisted(() => ({ ready: undefined as undefined | (() => void) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  useCheckoutElements: () => ({ type: 'success', checkout: {} }),
  PaymentElement: ({ onReady }: { onReady?: () => void }) => { stripe.ready = onReady; return null; },
}));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn() }) }));
vi.mock('@/components/DemoCheckoutNotice', () => ({ default: () => null }));
vi.mock('@/components/checkout/InvoiceSection', () => ({ default: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Fixture({ fullName, collectTermsOfService }: { fullName: string; collectTermsOfService: boolean }) {
  const [termsAccepted, setTermsAccepted] = React.useState(false);
  const invoice = { fullName, setFullName: vi.fn(), isLoadingProfile: false, country: 'PL' } as unknown as UseInvoiceDataReturn;
  const profileForm = useCheckoutProfileValues(null, invoice, 'buyer@example.com', 1);
  return React.createElement(CustomPaymentForm, {
    product: { id: 'test-product', name: 'Course', currency: 'PLN' } as Product,
    email: 'buyer@example.com', collectTermsOfService, isGuest: true, termsAccepted, onTermsAcceptedChange: setTermsAccepted,
    invoice, profileForm, onEmailChange: vi.fn(),
    pricing: { basePrice: 100, discountAmount: 0, totalGross: 100, totalNet: 100, vatRate: 0 } as PricingResult,
  });
}

function submit(props: { fullName: string; collectTermsOfService: boolean }) {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const view = render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en }, React.createElement(Fixture, props)));
  act(() => stripe.ready!());
  const form = view.container.querySelector('form')!;
  (view.getByRole('button', { name: /Pay/ }) as HTMLButtonElement).focus();
  act(() => { fireEvent.submit(form); });
  return { fetch };
}

it('moves focus to a full name that is too long', () => {
  const { fetch } = submit({ fullName: 'A'.repeat(201), collectTermsOfService: false });
  expect(fetch).not.toHaveBeenCalled();
  expect(document.activeElement?.id).toBe('fullName');
});

it('moves focus to the terms checkbox that must be accepted', () => {
  const { fetch } = submit({ fullName: 'Anna Nowak', collectTermsOfService: true });
  expect(fetch).not.toHaveBeenCalled();
  const active = document.activeElement as HTMLInputElement;
  expect(active.type).toBe('checkbox');
  expect(active.getAttribute('aria-invalid')).toBe('true');
});
