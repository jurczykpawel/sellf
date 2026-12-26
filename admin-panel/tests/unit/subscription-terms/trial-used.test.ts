// @vitest-environment happy-dom
/** After "the trial was already used" the checkout always opens a new session, so the buyer can pay. */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@/messages/en.json';
import PaidProductForm from '@/app/[locale]/checkout/[slug]/components/PaidProductForm';
import type { Product } from '@/types';

const typed = vi.hoisted(() => ({ address: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('email=buyer@example.com') }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ stripePublishableKey: 'pk_test_example' }) }));
vi.mock('@/components/providers/theme-provider', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
vi.mock('@/lib/stripe/client', () => ({ getStripeClient: () => Promise.resolve(null) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({ CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => children, useCheckoutElements: () => ({ type: 'loading' }) }));
vi.mock('@/hooks/useInvoiceData', () => ({ useInvoiceData: () => ({ fullName: 'Test Buyer', setFullName: vi.fn(), isLoadingProfile: false }) }));
vi.mock('@/hooks/useOrderBumps', () => ({ useOrderBumps: () => ({ orderBumps: [] }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn() }) }));
vi.mock('@/hooks/useCoupon', () => ({ useCoupon: () => ({ appliedCoupon: null }) }));
vi.mock('@/hooks/useOto', () => ({ useOto: () => ({ otoInfo: null }) }));
vi.mock('@/hooks/useCheckoutRedirect', () => ({ useCheckoutRedirect: () => ({ hasAccess: false }) }));
vi.mock('@/hooks/useFreeAccess', () => ({ useFreeAccess: () => ({ captcha: { isLoading: false }, pwywFreeEmail: '' }) }));
vi.mock('@/lib/actions/checkout', () => ({ signOutAndRedirectToCheckout: vi.fn() }));
vi.mock('@/components/captcha/CaptchaWidget', () => ({ default: () => null }));
vi.mock('@/app/[locale]/checkout/[slug]/components/ProductShowcase', () => ({ default: () => null }));
vi.mock('@/app/[locale]/checkout/[slug]/components/CouponField', () => ({ default: () => null }));
vi.mock('@/lib/orders/transfer-public', () => ({ getTransferAvailability: vi.fn() }));
type FormProps = { clientSecret: string; onTrialUsed(address: string): void; onRegisterServerUpdate(run: ((update: () => Promise<unknown>) => Promise<void>) | null): void };
vi.mock('@/app/[locale]/checkout/[slug]/components/CustomPaymentForm', () => ({ default: function Form(props: FormProps) {
  const { onRegisterServerUpdate: register } = props;
  React.useEffect(() => { register(async update => { await update(); }); return () => register(null); }, [register]);
  return React.createElement('button', { onClick: () => props.onTrialUsed(typed.address) }, `pay ${props.clientSecret}`);
} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

it.each(['buyer@example.com', 'other@example.com'])('opens a new session for %s', async address => {
  typed.address = address;
  let opened = 0;
  vi.stubGlobal('fetch', vi.fn(async (_: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (body.expireOnly) return Response.json({ success: true });
    opened += 1;
    return Response.json({ clientSecret: `cs_test_${opened}_secret_x`, checkoutSessionId: `cs_test_${opened}`, bindingToken: 'b', expiresInSeconds: 3600, trialDays: opened === 1 ? 14 : null });
  }));
  const product = { id: 'product', slug: 'plan', name: 'Plan', price: 49, currency: 'PLN', product_type: 'subscription', recurring_price: 49, billing_interval: 'month', billing_interval_count: 1, trial_days: 14 } as Product;
  render(React.createElement(NextIntlClientProvider, { locale: 'en', messages }, React.createElement(PaidProductForm, { product, collectTermsOfService: false, layoutMode: 'embedded' })));
  fireEvent.click(await screen.findByRole('button', { name: 'pay cs_test_1_secret_x' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'pay cs_test_2_secret_x' })).not.toBeNull(), { timeout: 4000 });
});
