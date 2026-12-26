// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import CustomPaymentForm from '@/app/[locale]/checkout/[slug]/components/CustomPaymentForm';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const stripe = vi.hoisted(() => ({ confirm: vi.fn(), updateEmail: vi.fn(async () => ({})), updateBillingAddress: vi.fn(async () => ({ type: 'success' })) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  useCheckoutElements: () => ({ type: 'success', checkout: stripe }),
  PaymentElement: ({ onReady }: { onReady(): void }) => { React.useEffect(onReady, [onReady]); return null; },
}));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn() }) }));
vi.mock('@/components/checkout/InvoiceSection', () => ({ default: () => null }));
vi.mock('@/components/DemoCheckoutNotice', () => ({ default: () => null }));
vi.mock('@/components/checkout/CheckoutProfileFields', () => ({ default: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers(); });

const plan = { id: 'product', price: 49, currency: 'PLN', product_type: 'subscription', recurring_price: 49, billing_interval: 'month', billing_interval_count: 1, trial_days: 14 };
function form(locale: 'en' | 'pl', extra = {}) {
  return render(React.createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en, children: React.createElement(CustomPaymentForm, {
    product: plan, email: 'buyer@example.com', invoice: { fullName: 'Test Buyer' }, profileForm: { errors: [], setErrors: vi.fn(), validate: () => true },
    onEmailChange: vi.fn(), collectTermsOfService: false, termsAccepted: true, onTermsAcceptedChange: vi.fn(),
    pricing: { basePrice: 49, totalPayable: 49 }, clientSecret: 'cs_test_open_secret_value', bindingToken: 'binding', ...extra,
  } as unknown as React.ComponentProps<typeof CustomPaymentForm>) }));
}
const amount = (locale: 'en' | 'pl') => locale === 'pl' ? /Płacisz dziś 49,00\s*zł/ : /Pay today: PLN\s*49\.00/;

it.each(['en', 'pl'] as const)('shows the amount due today to a buyer without a trial (%s)', locale => {
  const view = form(locale, { trialDays: null });
  expect(view.container.textContent).toMatch(amount(locale));
  expect(screen.queryByTestId('trial-terms')).toBeNull();
});

it.each(['en', 'pl'] as const)('shows the trial and its first payment to a buyer who gets one (%s)', locale => {
  const view = form(locale, { trialDays: 14 });
  expect(screen.getByTestId('trial-terms')).toBeTruthy();
  expect(view.container.textContent).not.toMatch(amount(locale));
});

it('asks for a new session, without charging, when the typed address had the trial', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/validate-email'
    ? Response.json({ success: true, data: { isValid: true } })
    : Response.json({ success: false, code: 'trial_used' }, { status: 409 })));
  const used = vi.fn();
  const view = form('en', { trialDays: 14, onTrialUsed: used });
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => expect(used).toHaveBeenCalledWith('buyer@example.com'));
  expect(stripe.confirm).not.toHaveBeenCalled();
});
