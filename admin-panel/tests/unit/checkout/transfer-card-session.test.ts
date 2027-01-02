// @vitest-environment happy-dom
/** The checkout keeps the pair of its started card payment until it is settled. */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PaidProductForm from '@/app/[locale]/checkout/[slug]/components/PaidProductForm';
import { AuthProvider } from '@/contexts/AuthContext';
import en from '@/messages/en.json';

const state = vi.hoisted(() => ({ user: null as null | { id: string; email: string }, provider: false, loading: false, email: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(`email=${state.email}`), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', async original => {
  const actual = await original<typeof import('@/contexts/AuthContext')>();
  return { ...actual, useAuth: () => {
    const auth = actual.useAuth();
    return state.provider ? auth : { user: state.user, isAdmin: false, loading: state.loading };
  } };
});
vi.mock('@/lib/supabase/client', () => ({ createClient: async () => ({
  auth: {
    getSession: async () => ({ data: { session: { user: state.user } } }),
    getUser: async () => ({ data: { user: state.user } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
  },
  rpc: async () => ({ data: false }),
}) }));
vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ stripePublishableKey: 'pk_test_fixture' }) }));
vi.mock('@/components/providers/theme-provider', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
vi.mock('@/lib/stripe/client', () => ({ getStripeClient: () => 'stripe' }));
vi.mock('@/hooks/useOrderBumps', () => ({ useOrderBumps: () => ({ orderBumps: [] }) }));
vi.mock('@/hooks/useTracking', () => ({ useTracking: () => ({ track: vi.fn() }) }));
vi.mock('@/hooks/useCartTracking', () => ({ useCartTracking: () => {} }));
vi.mock('@/hooks/useOto', () => ({ useOto: () => ({}) }));
vi.mock('@/hooks/useFreeAccess', () => ({ useFreeAccess: () => ({}) }));
vi.mock('@/hooks/useCheckoutRedirect', () => ({ useCheckoutRedirect: () => ({}) }));
vi.mock('@/hooks/useInvoiceData', () => ({ useInvoiceData: () => ({ fullName: 'Test Buyer', country: 'PL', nip: '', companyName: '' }) }));
vi.mock('@/hooks/useReloadAfterSignOut', () => ({ useReloadAfterSignOut: () => {} }));
vi.mock('@/hooks/useCoupon', () => ({ useCoupon: () => ({ appliedCoupon: null, isVerifyingCoupon: false, showCouponInput: false }) }));
vi.mock('@/lib/orders/transfer-public', () => ({ getTransferAvailability: async () => ({ enabled: true, dueDays: 14, reservationHours: null, accessOnPlacement: false }) }));
vi.mock('@/lib/checkout-modules/validate', () => ({ validateCheckoutModules: () => ({ success: true }) }));
vi.mock('@/components/captcha/CaptchaWidget', () => ({ default: ({ onVerify, resetTrigger }: { onVerify(token: string): void; resetTrigger: number }) => {
  React.useEffect(() => onVerify('solved'), [onVerify, resetTrigger]);
  return null;
} }));
vi.mock('@/components/DemoCheckoutNotice', () => ({ default: () => null }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  useCheckoutElements: () => ({ type: 'success', checkout: { runServerUpdate: async (run: () => Promise<unknown>) => { await run(); return {}; }, updateEmail: async () => ({}), updateBillingAddress: async () => ({}) } }),
  PaymentElement: ({ onReady }: { onReady(): void }) => { React.useEffect(onReady, [onReady]); return null; },
  CheckoutElementsProvider: ({ children }: React.PropsWithChildren) => React.createElement('div', { 'data-testid': 'card' }, children),
}));

afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.sessionStorage.clear();
  state.provider = false; state.user = null; state.loading = false;
});

type Body = Record<string, unknown>;
type Answer = () => Response | Promise<Response>;
const pair = (id: string) => ({ clientSecret: `${id}_secret_value`, bindingToken: `binding-${id}` });
const sessionAnswer = (id: string) => Response.json({ checkoutSessionId: id, ...pair(id) });

function checkout() {
  const id = crypto.randomUUID();
  state.email = `pair-${id}@example.com`;
  const product = { id, slug: `pair-${id}`, name: 'Product', price: 100, currency: 'PLN', is_active: true, product_type: 'one_time',
    checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] } };
  const card: Body[] = [];
  const transfer: Body[] = [];
  const checks: Body[] = [];
  const answers = { card: [] as Answer[], transfer: [] as Answer[] };
  let session = 0;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/validate-email') return Response.json({ success: true, data: { isValid: true } });
    if (url === '/api/orders/bank-transfer') {
      transfer.push(JSON.parse(String(init?.body)));
      return answers.transfer.shift()?.() ?? Response.json({ error: 'Order unavailable' }, { status: 503 });
    }
    if (url !== '/api/create-payment-intent') return Response.json({ success: true });
    const body = JSON.parse(String(init?.body));
    if (body.expireOnly) { checks.push(body); return Response.json({ success: true }); }
    card.push(body);
    return answers.card.shift()?.() ?? sessionAnswer(`cs_test_${++session}${id.replaceAll('-', '')}`);
  });
  const tree = () => React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(PaidProductForm, { product, collectTermsOfService: false } as unknown as React.ComponentProps<typeof PaidProductForm>));
  const view = render(state.provider ? React.createElement(AuthProvider, { children: tree() }) : tree());
  const choose = async (method: 'online' | 'transfer') => {
    const radio = await waitFor(() => {
      const input = view.container.querySelector<HTMLInputElement>(`input[name=payment-method][value=${method}]`);
      expect(input?.disabled).toBe(false);
      return input!;
    });
    await act(async () => { fireEvent.click(radio); });
  };
  const button = () => screen.getByRole<HTMLButtonElement>('button', { name: /Order with obligation to pay|Processing/ });
  const order = async () => {
    await waitFor(() => expect(button().disabled).toBe(false));
    await act(async () => { fireEvent.submit(button().closest('form')!); });
  };
  const opened = async () => {
    await choose('online');
    await screen.findByTestId('card');
    return pair(`cs_test_1${id.replaceAll('-', '')}`);
  };
  return { product, card, transfer, checks, answers, choose, order, button, opened, rerender: () => view.rerender(tree()) };
}

function disableStorage() {
  const refuse = () => { throw new Error('Storage is disabled'); };
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(refuse);
}

describe('the started card payment of this checkout', () => {
  it.each([
    ['503', true, () => Response.json({ error: 'Unavailable' }, { status: 503 })],
    ['503', false, () => Response.json({ error: 'Unavailable' }, { status: 503 })],
    ['a lost response', true, () => { throw new TypeError('Failed to fetch'); }],
    ['a lost response', false, () => { throw new TypeError('Failed to fetch'); }],
  ] as const)('goes with the next transfer after %s (session storage %s)', async (_name, storage, failure) => {
    if (!storage) disableStorage();
    const view = checkout();
    const started = await view.opened();
    view.answers.transfer.push(failure);
    await view.choose('transfer');
    await view.order();
    await view.order();
    await waitFor(() => expect(view.transfer).toHaveLength(2));
    expect(view.transfer.map(body => body.cardSession)).toEqual([started, started]);
  });

  it.each([true, false])('is named as own when the buyer returns to the card after a failed transfer (session storage %s)', async storage => {
    if (!storage) disableStorage();
    const view = checkout();
    const started = await view.opened();
    await view.choose('transfer');
    await view.order();
    await view.choose('online');
    await waitFor(() => expect(view.card).toHaveLength(2));
    expect(view.card[1]).toMatchObject({ ownSession: started });
    expect(view.card[1].clientSecret).toBeUndefined();
    expect(view.card[1].cancelAction).toBeUndefined();
  });

  it('is dropped once the server says it is not this buyer\'s', async () => {
    const view = checkout();
    const started = await view.opened();
    view.answers.transfer.push(() => Response.json({ code: 'CHECKOUT_BINDING' }, { status: 403 }));
    await view.choose('transfer');
    await view.order();
    await view.order();
    await waitFor(() => expect(view.transfer).toHaveLength(2));
    expect(view.transfer.map(body => body.cardSession)).toEqual([started, undefined]);
  });

  it('holds the transfer until the account is known and keeps the saved session', async () => {
    state.loading = true;
    const view = checkout();
    const key = `sellf:checkout-session:${view.product.slug}`;
    const saved = pair('cs_test_saved');
    window.sessionStorage.setItem(key, JSON.stringify({ userId: 'buyer-id', ...saved }));
    await view.choose('transfer');
    expect(view.button().disabled).toBe(true);
    await act(async () => { fireEvent.submit(view.button().closest('form')!); });
    expect(view.transfer).toHaveLength(0);
    expect(window.sessionStorage.getItem(key)).toContain(saved.clientSecret);
    state.user = { id: 'buyer-id', email: state.email };
    state.loading = false;
    view.rerender();
    await view.order();
    await waitFor(() => expect(view.transfer).toHaveLength(1));
    expect(view.transfer[0].cardSession).toEqual(saved);
  });

  it('is awaited when the transfer is ordered before the card session opened', async () => {
    const view = checkout();
    let answer!: (response: Response) => void;
    view.answers.card.push(() => new Promise<Response>(resolve => { answer = resolve; }));
    await view.choose('online');
    await waitFor(() => expect(view.card).toHaveLength(1));
    await view.choose('transfer');
    await view.order();
    expect(view.transfer).toHaveLength(0);
    expect(view.button().disabled).toBe(true);
    await act(async () => { answer(sessionAnswer('cs_test_late')); });
    await waitFor(() => expect(view.transfer).toHaveLength(1));
    expect(view.transfer[0].cardSession).toEqual(pair('cs_test_late'));
  });

  it.each([true, false])('is only named as own after signing in without a reload (session storage %s)', async storage => {
    if (!storage) disableStorage();
    const view = checkout();
    const started = await view.opened();
    view.answers.card.push(() => Response.json({ code: 'CHECKOUT_PAYMENT_ACTION' }, { status: 409 }));
    state.user = { id: 'buyer-id', email: state.email };
    view.rerender();
    await screen.findByRole('heading', { name: 'Checking your payment' });
    expect(view.card).toHaveLength(2);
    expect(view.card[1]).toMatchObject({ ownSession: started });
    expect(view.card[1].clientSecret).toBeUndefined();
    expect(view.card[1].bindingToken).toBeUndefined();
    expect(view.card[1].cancelAction).toBeUndefined();
    expect(screen.queryByTestId('card')).toBeNull();
  });

  it.each([['another account', { id: 'buyer-b', email: 'b@example.com' }], ['nobody (signed out)', null]] as const)(
    'stays with its account when the checkout changes to %s', async (_name, next) => {
      state.user = { id: 'buyer-a', email: 'a@example.com' };
      const view = checkout();
      await view.opened();
      state.user = next;
      view.rerender();
      await waitFor(() => expect(view.card).toHaveLength(2));
      await screen.findByTestId('card');
      expect(view.card[1].clientSecret).toBeUndefined();
      expect(view.card[1].bindingToken).toBeUndefined();
      expect(view.card[1].ownSession).toBeUndefined();
      expect(view.card[1].cancelAction).toBeUndefined();
      expect(screen.queryByText(en.checkout.paymentError)).toBeNull();
    });

  it('is named as own when the buyer signs in while the guest session is still opening', async () => {
    const view = checkout();
    let answer!: (response: Response) => void;
    view.answers.card.push(() => new Promise<Response>(resolve => { answer = resolve; }));
    await view.choose('online');
    await waitFor(() => expect(view.card).toHaveLength(1));
    state.user = { id: 'buyer-id', email: state.email };
    view.rerender();
    await act(async () => { answer(sessionAnswer('cs_test_guest')); });
    await waitFor(() => expect(view.card).toHaveLength(2));
    expect(view.card[1]).toMatchObject({ ownSession: pair('cs_test_guest') });
    expect(view.card[1].clientSecret).toBeUndefined();
    expect(view.card[1].cancelAction).toBeUndefined();
  });
});

const account = () => ({ id: crypto.randomUUID(), email: `buyer-${crypto.randomUUID()}@example.com` });
const approval = () => Response.json({ code: 'CHECKOUT_PAYMENT_ACTION' }, { status: 409 });

describe('the buyer of each checkout session', () => {
  it.each(['cleared', 'blocked'])('keeps the guest pair when storage is %s after the card opens', async mode => {
    const view = checkout();
    const started = await view.opened();
    if (mode === 'blocked') disableStorage();
    else window.sessionStorage.clear();
    await view.choose('transfer');
    await view.order();
    expect(view.transfer[0].cardSession).toEqual(started);
  });

  it('uses the original account session after a second buyer opens a card', async () => {
    const buyer = state.user = account();
    const view = checkout();
    const started = await view.opened();
    state.user = account();
    view.rerender();
    await waitFor(() => expect(view.card).toHaveLength(2));
    await view.choose('transfer');
    state.user = buyer;
    view.rerender();
    await view.order();
    expect(view.transfer[0].cardSession).toEqual(started);
  });

  it('opens the current account card after a transfer retry without continuing the previous buyer’s payment', async () => {
    state.user = account();
    const view = checkout();
    await view.opened();
    await view.choose('transfer');
    state.user = account();
    view.rerender();
    await view.order();
    expect(view.transfer[0].cardSession).toBeUndefined();
    await view.choose('online');
    await waitFor(() => expect(view.card).toHaveLength(2));
    expect(view.card[1].clientSecret).toBeUndefined();
    expect(view.card[1].ownSession).toBeUndefined();
    expect(view.card[1].cancelAction).toBeUndefined();
  });

  it.each([true, false])('stops a transfer on an account change while waiting for the card (original buyer returns %s)', async back => {
    const first = state.user = account();
    const view = checkout();
    const answer = Promise.withResolvers<Response>();
    view.answers.card.push(() => answer.promise);
    await view.choose('online');
    await waitFor(() => expect(view.card).toHaveLength(1));
    await view.choose('transfer');
    await view.order();
    state.user = account();
    view.rerender();
    if (back) {
      state.user = first;
      view.rerender();
    }
    await act(async () => { answer.resolve(sessionAnswer('cs_test_wait')); });
    expect(view.transfer).toHaveLength(0);
    expect(screen.getByText(en.bankTransfer.orderError)).toBeTruthy();
    expect(view.button().disabled).toBe(false);
  });

  it.each([true, false])('shows a pending bank approval only to its buyer after sign-in (guest start %s)', async guest => {
    if (!guest) state.user = account();
    const view = checkout();
    const started = await view.opened();
    await view.choose('transfer');
    view.answers.transfer.push(approval);
    await view.order();
    await screen.findByText('Checking your payment');
    state.user = account();
    view.rerender();
    if (guest) {
      fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
      await waitFor(() => expect(view.checks[0]).toMatchObject({ ...started, cancelAction: true }));
    } else {
      expect(screen.queryByText('Checking your payment')).toBeNull();
      await view.order();
      expect(view.transfer[1].cardSession).toBeUndefined();
      expect(view.checks).toHaveLength(0);
    }
  });

  it('leaves the transfer form ready when a previous buyer’s approval arrives late', async () => {
    state.user = account();
    const view = checkout();
    const started = await view.opened();
    await view.choose('transfer');
    const answer = Promise.withResolvers<Response>();
    view.answers.transfer.push(() => answer.promise);
    await view.order();
    expect(view.transfer[0].cardSession).toEqual(started);
    state.user = account();
    view.rerender();
    await act(async () => { answer.resolve(approval()); });
    expect(screen.queryByText('Checking your payment')).toBeNull();
    expect(view.button().disabled).toBe(false);
  });

  it('checks the payment returned by the transfer route without a local pair', async () => {
    state.user = account();
    const view = checkout();
    const cardSession = { clientSecret: 'cs_test_pending', bindingToken: 'signed' };
    view.answers.transfer.push(() => Response.json({ code: 'CHECKOUT_PAYMENT_ACTION', cardSession }, { status: 409 }));
    await view.choose('transfer');
    await view.order();
    expect(view.transfer[0].cardSession).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(view.checks[0]).toMatchObject({ ...cardSession, expireOnly: true, cancelAction: true }));
  });

  it('checks the payment returned by the card route without a local pair', async () => {
    state.user = account();
    const cardSession = { clientSecret: 'cs_test_elsewhere', bindingToken: 'signed' };
    const view = checkout();
    view.answers.card.push(() => Response.json({ code: 'CHECKOUT_PAYMENT_ACTION', cardSession }, { status: 409 }));
    await view.choose('online');
    fireEvent.click(await screen.findByRole('button', { name: 'Start over' }));
    await waitFor(() => expect(view.checks[0]).toMatchObject({ ...cardSession, expireOnly: true, cancelAction: true }));
  });

  it('resolves the buyer and enables transfers with local storage disabled', async () => {
    state.provider = true;
    state.user = account();
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('Storage disabled'); });
    const view = checkout();
    await view.choose('transfer');
    await view.order();
    expect(view.transfer[0].email).toBe(state.user.email);
  });
});
