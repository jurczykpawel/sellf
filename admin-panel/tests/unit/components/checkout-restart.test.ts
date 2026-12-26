// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import PaidProductForm from '@/app/[locale]/checkout/[slug]/components/PaidProductForm';
import en from '@/messages/en.json';
const params = new URLSearchParams('email=buyer@example.com');
vi.mock('next/navigation', () => ({ useSearchParams: () => params, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: state.user, isAdmin: false, loading: false }) }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ stripePublishableKey: 'pk_test_fixture' }) }));
vi.mock('@/components/providers/theme-provider', () => ({ useTheme: () => ({ resolvedTheme: state.theme }) }));
vi.mock('@/lib/stripe/client', () => ({ getStripeClient: () => 'stripe' }));
vi.mock('@/hooks/useOrderBumps', () => ({ useOrderBumps: () => ({ orderBumps: [] }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn() }) }));
vi.mock('@/hooks/useCartTracking', () => ({ useCartTracking: () => {} }));
vi.mock('@/hooks/useOto', () => ({ useOto: () => ({}) }));
vi.mock('@/hooks/useFreeAccess', () => ({ useFreeAccess: () => ({}) }));
vi.mock('@/hooks/useCheckoutRedirect', () => ({ useCheckoutRedirect: () => ({}) }));
vi.mock('@/hooks/useInvoiceData', () => ({ useInvoiceData: () => ({ fullName: 'Test Buyer', country: 'PL', nip: state.user ? '5260250995' : '', companyName: state.user ? 'Original' : '' }) }));
vi.mock('@/hooks/useCoupon', () => ({ useCoupon: () => ({ appliedCoupon: null, isVerifyingCoupon: false, showCouponInput: false }) }));
import type { InvoiceSectionState } from '@/hooks/useInvoiceSection';

const state = vi.hoisted(() => ({ theme: 'light', user: null as null | { email: string } }));
let section: InvoiceSectionState;
vi.mock('@/components/checkout/InvoiceSection', () => ({ default: (props: { section: InvoiceSectionState }) => {
  section = props.section;
  return null;
} }));
vi.mock('@/components/DemoCheckoutNotice', () => ({ default: () => null }));
const stripe = { runServerUpdate: async (update: () => Promise<unknown>) => { await update(); return {}; }, confirm: vi.fn(), updateEmail: async () => ({}), updateBillingAddress: async () => ({}) };
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  useCheckoutElements: () => ({ type: 'success', checkout: stripe }),
  PaymentElement: ({ onReady }: { onReady(): void }) => { React.useEffect(onReady, [onReady]); return null; },
  CheckoutElementsProvider: ({ children, options }: React.PropsWithChildren<{ options: { elementsOptions: { appearance: { theme: string } } } }>) =>
    React.createElement('div', { 'data-testid': 'card', 'data-theme': options.elementsOptions.appearance.theme }, children),
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); stripe.confirm.mockReset(); state.user = null; state.theme = 'light'; });

async function checkout(expire = false) {
  const id = crypto.randomUUID();
  const product = { id, slug: id, name: 'Product', price: 100, currency: 'PLN', is_active: true };
  const metadata: unknown[] = [];
  let session = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/validate-email') return Response.json({ success: true, data: { isValid: true } });
    if (url === '/api/update-payment-metadata') {
      metadata.push(JSON.parse(String(init.body)));
      if (expire && metadata.length === 1) return Response.json({ code: 'checkout_session_expired' }, { status: 409 });
      return Response.json({ success: true });
    }
    if (url !== '/api/create-payment-intent' || JSON.parse(String(init.body)).expireOnly) return Response.json({ success: true });
    const checkoutSessionId = 'cs_test_' + ++session;
    return Response.json({ checkoutSessionId, clientSecret: checkoutSessionId + '_secret_value', bindingToken: 'binding' });
  });
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(PaidProductForm, { product, collectInvoiceRecipient: true, collectTermsOfService: false } as React.ComponentProps<typeof PaidProductForm>));
  const view = render(tree());
  const card = await screen.findByTestId('card');
  const pay = async () => {
    await waitFor(() => expect(view.container.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(false));
    await act(async () => { fireEvent.submit(view.container.querySelector('form')!); });
  };
  return { card, pay, metadata, dark: () => { state.theme = 'dark'; view.rerender(tree()); } };
}

it.each([false, true])('keeps edited invoice after expiry (signed in %s)', async signedIn => {
  if (signedIn) state.user = { email: 'buyer@example.com' };
  const { pay, metadata, card } = await checkout(true);
  if (signedIn) expect(section.buyer.fields.companyName).toBe('Original');
  act(() => {
    section.setWant(true);
    section.setWantRecipient(true);
    for (const role of ['buyer', 'recipient'] as const) {
      section.setField(role, 'taxId', role === 'buyer' ? '5260250995' : '1181697228');
      section.setField(role, 'companyName', role + ' Ltd');
      section.setField(role, 'address', 'Test 1');
      section.setField(role, 'city', 'Warsaw');
      section.setField(role, 'postalCode', '00-001');
    }
  });
  const invoice = section.toSubmit();
  expect(invoice).toMatchObject({ buyer: { company_name: 'buyer Ltd', tax_id: '5260250995' }, recipient: { company_name: 'recipient Ltd' } });
  await pay();
  fireEvent.click(await screen.findByRole('button', { name: 'Start a new checkout' }));
  await waitFor(() => expect(screen.getByTestId('card')).not.toBe(card));
  expect(section.toSubmit()).toEqual(invoice);
  stripe.confirm.mockResolvedValue({ type: 'error', error: { message: 'Declined' } });
  await pay();
  await waitFor(() => expect(metadata[1]).toMatchObject({ invoice }));
});

it('switches Stripe fields immediately before payment', async () => {
  const { card, dark } = await checkout();
  expect(card.dataset.theme).toBe('stripe');
  dark();
  expect(screen.getByTestId('card').dataset.theme).toBe('night');
});

it('keeps Stripe mounted during confirmation and applies the current theme after refusal', async () => {
  const { card, pay, dark } = await checkout();
  let decline!: () => void;
  stripe.confirm.mockImplementation(() => new Promise(resolve => {
    decline = () => resolve({ type: 'error', error: { message: 'Declined' } });
  }));
  await pay();
  await waitFor(() => expect(stripe.confirm).toHaveBeenCalledOnce());
  dark();
  expect(screen.getByTestId('card')).toBe(card);
  expect(card.dataset.theme).toBe('stripe');
  await act(async () => decline());
  expect(screen.getByTestId('card').dataset.theme).toBe('night');
  expect(stripe.confirm).toHaveBeenCalledOnce();
});
