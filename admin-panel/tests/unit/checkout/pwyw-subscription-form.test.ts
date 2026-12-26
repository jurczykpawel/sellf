// @vitest-environment happy-dom
import React from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PaidProductForm from '@/app/[locale]/checkout/[slug]/components/PaidProductForm';
import pl from '@/messages/pl.json';

const provider = vi.hoisted(() => ({ secret: null as string | null }));
const params = new URLSearchParams();
vi.mock('next/navigation', () => ({ useSearchParams: () => params, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, isAdmin: false, loading: false }) }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ stripePublishableKey: 'pk_test_fixture' }) }));
vi.mock('@/components/providers/theme-provider', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
vi.mock('@/lib/stripe/client', () => ({ getStripeClient: () => 'stripe' }));
vi.mock('@/hooks/useOrderBumps', () => ({ useOrderBumps: () => ({ orderBumps: [] }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn() }) }));
vi.mock('@/hooks/useCartTracking', () => ({ useCartTracking: () => {} }));
vi.mock('@/hooks/useOto', () => ({ useOto: () => ({}) }));
vi.mock('@/hooks/useFreeAccess', () => ({ useFreeAccess: () => ({}) }));
vi.mock('@/hooks/useCheckoutRedirect', () => ({ useCheckoutRedirect: () => ({}) }));
vi.mock('@/hooks/useInvoiceData', () => ({ useInvoiceData: () => ({ fullName: '' }) }));
vi.mock('@/hooks/useCoupon', () => ({ useCoupon: () => ({ appliedCoupon: null, isVerifyingCoupon: false, showCouponInput: false }) }));
vi.mock('@/lib/orders/transfer-public', () => ({ getTransferAvailability: async () => ({ enabled: false }) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({ CheckoutElementsProvider: ({ options }: { options: { clientSecret: string } }) => {
  provider.secret = options.clientSecret; return null;
} }));
vi.mock('@/app/[locale]/checkout/[slug]/components/CustomPaymentForm', () => ({
  default: ({ renderInSession }: { renderInSession(fields: React.ReactNode): React.ReactNode }) => renderInSession(null),
}));

const calls: Array<Record<string, unknown>> = [];
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    calls.push(JSON.parse(init!.body as string));
    return Response.json({ clientSecret: 'cs_test_pwyw_secret_x', checkoutSessionId: 'cs_test_pwyw', bindingToken: 'b', trialDays: null });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('mounts the payment methods of the returned session for a guest without an address', async () => {
  const product = { id: 'p', slug: 'support', name: 'Wsparcie', description: '', price: 19, recurring_price: 19, currency: 'PLN', is_active: true,
    product_type: 'subscription', billing_interval: 'month', billing_interval_count: 1, allow_custom_price: true, custom_price_min: 19, custom_price_presets: [30] };
  render(React.createElement(NextIntlClientProvider, { locale: 'pl', messages: pl, timeZone: 'UTC' },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>)));
  await waitFor(() => expect(provider.secret).toBe('cs_test_pwyw_secret_x'));
  expect(calls[0]).toMatchObject({ productId: 'p', customAmount: 19 });
  expect(calls[0].email).toBeUndefined();
});
