// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import { setExternalConsentMode } from '@/lib/consent/browser';
import { startExternalConsent } from '@/lib/consent/external';
import CustomPaymentForm from '../components/payment-form-fixture';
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

function tree(locale: 'en' | 'pl', extra = {}) {
  return React.createElement(NextIntlClientProvider, { locale, messages: locale === 'pl' ? pl : en, children: React.createElement(CustomPaymentForm, {
    product: { id: 'product', price: 100, currency: 'PLN' },
    email: 'buyer@example.com', invoice: { fullName: 'Test Buyer' },
    profileForm: { errors: [], setErrors: vi.fn(), validate: () => true },
    onEmailChange: vi.fn(), collectTermsOfService: false, termsAccepted: true,
    onTermsAcceptedChange: vi.fn(), pricing: { basePrice: 100, totalPayable: 100 },
    clientSecret: 'cs_test_open_secret_value', bindingToken: 'binding', ...extra,
  } as unknown as React.ComponentProps<typeof CustomPaymentForm>) });
}

function form(locale: 'en' | 'pl', extra = {}) { return render(tree(locale, extra)); }

it.each(['en', 'pl'] as const)('offers a fresh checkout after expiry in %s without confirming payment', async locale => {
  const restart = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/validate-email'
    ? Response.json({ success: true, data: { isValid: true } })
    : Response.json({ success: false, code: 'checkout_session_expired' }, { status: 409 })));
  const view = form(locale, { onSessionExpired: restart });
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  await screen.findByText(locale === 'pl' ? 'Sesja płatności wygasła.' : 'Your payment session has expired.');
  fireEvent.click(screen.getByRole('button', { name: locale === 'pl' ? 'Rozpocznij nowy koszyk' : 'Start a new checkout' }));
  expect(restart).toHaveBeenCalledOnce();
  expect(stripe.confirm).not.toHaveBeenCalled();
  expect(view.container.querySelector('button[type=submit]')).toBeNull();
});

it('retires the pay button when the session deadline passes without a submit', async () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const view = form('pl', { sessionDeadline: performance.now() - 1, onSessionExpired: vi.fn() });
  await screen.findByText('Sesja płatności wygasła.');
  expect(view.container.querySelector('button[type=submit]')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it.each([['en', 'EMAIL_TOO_LONG'], ['pl', 'EMAIL_TOO_LONG'], ['en', 'INVALID_EMAIL_FORMAT'], ['pl', 'INVALID_EMAIL_FORMAT']] as const)('localizes %s email feedback for %s beside the field and clears it on edit', async (locale, detail) => {
  const fetch = vi.fn(async () => Response.json({ success: false, error: 'Invalid email format', code: 'invalid_email', detail }, { status: 400 }));
  vi.stubGlobal('fetch', fetch);
  const view = form(locale);
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  const messages = locale === 'pl' ? pl.checkout : en.checkout;
  const error = await screen.findByText(detail === 'EMAIL_TOO_LONG' ? messages.emailTooLong : messages.emailInvalidFormat);
  const email = view.container.querySelector('input[type=email]')!;
  expect(email.getAttribute('aria-invalid')).toBe('true');
  expect(email.getAttribute('aria-describedby')).toBe(error.id);
  expect(view.container.textContent).not.toContain('Invalid email format');
  fireEvent.change(email, { target: { value: 'new@example.com' } });
  expect(error.isConnected).toBe(false);
  expect(stripe.confirm).not.toHaveBeenCalled();
});

it.each([false, true])('keeps a fresh %s event checkout usable with client clock two hours ahead', async eventMode => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);
  const view = form('en', { product: { id: 'product', price: 100, currency: 'PLN', event_mode: eventMode }, expiresAt: Math.floor(Date.now() / 1000) - 3600, sessionDeadline: performance.now() + 1800_000 });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(view.container.querySelector('button[type=submit]')).not.toBeNull();
  expect(view.container.textContent).not.toContain('Your payment session has expired.');
  vi.restoreAllMocks();
});


it.each([['en', 'signature'], ['en', 'invalid'], ['pl', 'signature'], ['pl', 'invalid']] as const)('explains the changed cart in %s when %s changes during validation', async (locale, change) => {
  let release!: (value: Response) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { release = resolve; })));
  const view = form(locale, { cartSignature: 'first' });
  fireEvent.submit(view.container.querySelector('form')!);
  view.rerender(tree(locale, { cartSignature: change === 'signature' ? 'second' : 'first', quantityInvalid: change === 'invalid' }));
  await act(async () => { release(Response.json({ success: true })); });
  expect(stripe.updateBillingAddress).toHaveBeenCalled();
  expect(stripe.confirm).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain(locale === 'pl' ? 'Koszyk się zmienił. Sprawdź go przed ponowną próbą płatności.' : 'Your cart has changed. Review it before paying again.');
  expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(change === 'invalid');
});

it('retains payment authentication past the local deadline and expires after a declined confirmation', async () => {
  let finish!: (value: unknown) => void;
  stripe.confirm.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, data: { isValid: true } })));
  const view = form('en', { sessionDeadline: performance.now() + 100 });
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => expect(stripe.confirm).toHaveBeenCalledOnce());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)); });
  expect(view.container.textContent).not.toContain('Your payment session has expired.');
  expect(view.container.querySelector('form')).not.toBeNull();
  await act(async () => { finish({ type: 'error', error: { message: 'Declined' } }); });
  await screen.findByText('Your payment session has expired.');
});

it('does not send a session deadline in buyer details', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ success: true, data: { isValid: true } }));
  vi.stubGlobal('fetch', fetch);
  stripe.confirm.mockResolvedValueOnce({ type: 'error', error: { message: 'Declined' } });
  const view = form('en', { expiresAt: Math.floor(Date.now() / 1000) + 1800, sessionDeadline: performance.now() + 10000 });
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => expect(stripe.confirm).toHaveBeenCalled());
  const [, init] = fetch.mock.calls.find(([url]) => url === '/api/update-payment-metadata')!;
  expect(JSON.parse(init.body as string)).not.toHaveProperty('expiresAt');
  expect(JSON.parse(init.body as string)).not.toHaveProperty('sessionDeadline');
});

it.each([en, pl])('keeps email validation messages in checkout only', messages => {
  expect(messages.navigation).not.toHaveProperty('emailTooLong');
  expect(messages.navigation).not.toHaveProperty('emailInvalidFormat');
  expect(messages.checkout.emailTooLong).toBeTruthy();
  expect(messages.checkout.emailInvalidFormat).toBeTruthy();
});

it.each(['en', 'pl'] as const)('rejects a legacy name longer than the stored limit beside the field in %s', async locale => {
  const fetcher = vi.fn(async () => Response.json({ success: true, data: { isValid: true } })); vi.stubGlobal('fetch', fetcher);
  const view = form(locale, { invoice: { fullName: 'R'.repeat(200) + 'Ż', setFullName: vi.fn() } });
  fireEvent.submit(view.container.querySelector('form')!);
  const input = view.container.querySelector('#fullName')!;
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain('200');
  expect(fetcher).not.toHaveBeenCalled();
  expect(stripe.confirm).not.toHaveBeenCalled();
  view.rerender(tree(locale, { invoice: { fullName: 'R'.repeat(199) + 'Ż', setFullName: vi.fn() } }));
  expect(view.container.querySelector('#fullName')?.getAttribute('aria-invalid')).toBe('false');
});

it.each(['en','pl'] as const)('marks the pending cart in %s and explains a quantity conflict', async locale => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/validate-email'
    ? Response.json({success:true,data:{isValid:true}})
    : Response.json({success:false,code:'quantity_snapshot_mismatch'},{status:409})));
  const view=form(locale,{cartUpdating:true,quantityInvalid:true});
  const button=view.container.querySelector('button[type=submit]')!;
  expect(button.getAttribute('data-checkout-pending')).toBe('true');
  expect(screen.getByText(locale==='pl'?/Aktualizujemy koszyk/:/Updating your cart/).getAttribute('role')).toBe('status');
  view.rerender(tree(locale));
  fireEvent.submit(view.container.querySelector('form')!);
  expect((await screen.findByRole('alert')).textContent).toContain(locale==='pl'?'Koszyk się zmienił':'Your cart has changed');
  expect(stripe.confirm).not.toHaveBeenCalled();
});

// E3-B3: an empty required custom field (license domain) showed the raw key `checkout.customFieldsInvalid`
// above the button and no error beside the field.
const domainField = { id: '_sellf_license_domain', type: 'domain', label: { en: 'License domain', pl: 'Domena licencji' }, required: true, max_length: 253 };
function FieldsHarness({ locale, initial = {} }: { locale: 'en' | 'pl'; initial?: Record<string, string> }) {
  const [values, setValues] = React.useState<Record<string, string>>(initial);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  return tree(locale, { customFieldDefs: [domainField], customFieldValues: values, onCustomFieldValuesChange: setValues, customFieldErrors: errors, onCustomFieldErrorsChange: setErrors });
}
it.each(['en', 'pl'] as const)('explains an empty required custom field beside it in %s before saving details', async locale => {
  const fetcher = vi.fn(async () => Response.json({ success: true, data: { isValid: true } })); vi.stubGlobal('fetch', fetcher);
  const view = render(React.createElement(FieldsHarness, { locale }));
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  const messages = locale === 'pl' ? pl.checkout : en.checkout;
  const input = await screen.findByLabelText(new RegExp(domainField.label[locale]));
  await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(messages.customFieldErrors.required);
  expect(screen.getAllByRole('alert').map(a => a.textContent).join(' ')).toContain(messages.customFieldsInvalid);
  expect(view.container.textContent).not.toContain('customFieldsInvalid');
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'buyer.example.com' } });
  expect(input.getAttribute('aria-invalid')).toBe('false');
});
it.each(['en', 'pl'] as const)('shows a custom field the server refused beside it in %s', async locale => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/validate-email'
    ? Response.json({ success: true, data: { isValid: true } })
    : Response.json({ success: false, error: 'Invalid custom field values', details: { _sellf_license_domain: 'invalid_domain' } }, { status: 400 })));
  const view = render(React.createElement(FieldsHarness, { locale, initial: { _sellf_license_domain: 'buyer.example.com' } }));
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  const messages = locale === 'pl' ? pl.checkout : en.checkout;
  const input = screen.getByLabelText(new RegExp(domainField.label[locale]));
  await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(messages.customFieldErrors.invalidDomain);
  expect(screen.getAllByRole('alert').map(a => a.textContent).join(' ')).toContain(messages.customFieldsInvalid);
  expect(stripe.confirm).not.toHaveBeenCalled();
});

it('pays although the public address check already refused the buyer address five times @N1 @J792', async () => {
  const fetch = vi.fn(async (url: string) => url === '/api/validate-email'
    ? Response.json({ success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded.' } }, { status: 429 })
    : Response.json({ success: true }));
  vi.stubGlobal('fetch', fetch);
  for (let attempt = 0; attempt < 5; attempt++) await fetch('/api/validate-email');
  stripe.confirm.mockResolvedValueOnce({ type: 'success' });
  const view = form('en');
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => expect(stripe.confirm).toHaveBeenCalledOnce());
  expect(fetch.mock.calls.filter(([url]) => url === '/api/validate-email')).toHaveLength(5);
  expect(fetch.mock.calls.filter(([url]) => url === '/api/update-payment-metadata')).toHaveLength(1);
});

it.each(['en', 'pl'] as const)('shows the server refusal of a disposable address in %s without paying', async locale => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false, error: 'Disposable email addresses are not allowed', code: 'invalid_email', detail: 'DISPOSABLE_EMAIL' }, { status: 400 })));
  const view = form(locale);
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  const email = view.container.querySelector('#checkoutEmail')!;
  await waitFor(() => expect(email.getAttribute('aria-invalid')).toBe('true'));
  expect(document.activeElement).toBe(email);
  expect(document.getElementById(email.getAttribute('aria-describedby')!)?.textContent)
    .toBe(locale === 'pl' ? 'Podaj stały adres e-mail, żeby otrzymać potwierdzenie zakupu.' : 'Use a permanent email address to receive your purchase confirmation.');
  expect(stripe.confirm).not.toHaveBeenCalled();
});

it.each(['en', 'pl'] as const)('drops the "check the marked fields" summary in %s once no field is marked any more', async locale => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/validate-email'
    ? Response.json({ success: true, data: { isValid: true } })
    : Response.json({ errors: [{ field: 'participants.0.email', code: 'invalid' }] }, { status: 422 })));
  const profile = { v: 1, modules: [{ id: 'buyer', types: ['person'] }] };
  const marked = [{ field: 'participants.0.email', code: 'invalid' }];
  const withErrors = (errors: unknown[]) => tree(locale, { product: { id: 'product', price: 100, currency: 'PLN', checkout_profile: profile }, profileForm: { errors, setErrors: vi.fn(), validate: () => true, values: {} } });
  const view = render(withErrors([]));
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  const summary = (locale === 'pl' ? pl : en).checkout.profile.fixFields;
  view.rerender(withErrors(marked));
  await screen.findByText(summary);
  // A pasted participant list fixed the marked fields.
  view.rerender(withErrors([]));
  expect(screen.queryByText(summary)).toBeNull();
});

it('keeps the buyer fields and clears session messages when a new session replaces the Stripe fields', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false, code: 'checkout_session_expired' }, { status: 409 })));
  const onEmailChange = vi.fn();
  const mounts = vi.fn();
  const Session = ({ children }: { children?: React.ReactNode }) => { React.useEffect(() => { mounts(); }, []); return children; };
  const session = (id: string) => tree('en', { clientSecret: id, onEmailChange, renderInSession: (fields: React.ReactNode) => React.createElement(Session, { key: id }, fields) });
  const view = render(session('cs_test_1'));
  const email = view.container.querySelector<HTMLInputElement>('#checkoutEmail')!;
  fireEvent.change(email, { target: { value: 'half' } });
  email.focus();
  view.rerender(session('cs_test_2'));
  expect(mounts).toHaveBeenCalledTimes(2);
  expect(view.container.querySelector('#checkoutEmail')).toBe(email);
  expect(document.activeElement).toBe(email);
  expect(email.value).toBe('half');
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  await screen.findByText('Your payment session has expired.');
  view.rerender(session('cs_test_3'));
  expect(screen.queryByText('Your payment session has expired.')).toBeNull();
  expect(view.container.querySelector<HTMLInputElement>('#checkoutEmail')!.value).toBe('half');
});

it('gives a signed-in buyer the account address when they sign in on an open checkout', () => {
  const view = form('en', { email: 'guest@example.com', isGuest: true });
  view.rerender(tree('en', { email: 'account@example.com', accountEmail: 'account@example.com', isGuest: false }));
  expect(view.container.querySelector('#checkoutEmail')).toBeNull();
  expect(screen.getByText('account@example.com')).toBeTruthy();
});

it.each([true, false])('reads the seller banner again at Pay (marketing %s) and stops when saving fails', async marketing => {
  const consent = { marketing: !marketing, statistics: false };
  vi.stubGlobal('Cookiebot', { hasResponse: true, consent });
  const stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, window);
  setExternalConsentMode(true);
  try {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ success: false, code: 'details_not_saved' }, { status: 503 }));
    vi.stubGlobal('fetch', fetcher);
    const view = form('en');
    await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
    consent.marketing = marketing;
    window.dispatchEvent(new Event(marketing ? 'CookiebotOnAccept' : 'CookiebotOnDecline'));
    fireEvent.submit(view.container.querySelector('form')!);
    await screen.findByText(en.checkout.detailsNotSaved);
    expect(JSON.parse(String(fetcher.mock.calls[0][1].body)).consent).toBe(marketing ? 'marketing' : 'none');
    expect(stripe.confirm).not.toHaveBeenCalled();
  } finally {
    stop();
    setExternalConsentMode(false);
  }
});

it('submits the account email over a different link email and focuses the account on rejection', async () => {
  const request = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ code: 'invalid_email', detail: 'INVALID_EMAIL_FORMAT' }, { status: 400 }));
  vi.stubGlobal('fetch', request);
  const view = form('en', { accountEmail: 'account@example.com', isGuest: false });
  const pay = view.container.querySelector<HTMLButtonElement>('button[type=submit]')!;
  await waitFor(() => expect(pay.disabled).toBe(false));
  fireEvent.click(pay);
  await screen.findByText(en.checkout.emailInvalidFormat);
  expect(JSON.parse(String(request.mock.calls[0][1].body)).email).toBe('account@example.com');
  expect(document.activeElement?.id).toBe('buyer.email');
});

it('stops before confirming a wallet payment when the last unit is gone', async () => {
  const onSaleUnits = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'sale_units_unavailable', left: 0 }, { status: 409 })));
  const view = form('pl', { onSaleUnits, expressCheckoutConfig: { enabled: true, applePay: true, googlePay: true, link: false } });
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => expect(onSaleUnits).toHaveBeenCalledWith(0));
  expect(stripe.confirm).not.toHaveBeenCalled();
});

it.each([['DE', 'DE'], ['Germany', 'PL']])('prices a profile without a country field for the account country %s, and leaves the country to the server', async (account, priced) => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ success: true, data: { isValid: true } }));
  vi.stubGlobal('fetch', fetch);
  const person = { first_name: 'Test', last_name: 'Buyer', email: 'buyer@example.com' };
  const view = form('en', {
    taxMode: 'stripe_tax', invoice: { fullName: 'Test Buyer', country: account },
    product: { id: 'product', price: 100, currency: 'PLN', checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'] }] } },
    profileForm: { errors: [], setErrors: vi.fn(), validate: () => true, person, buyerType: 'person', values: { buyer: { type: 'person', ...person } }, invoiceSection: { mode: 'manual' } },
  });
  await waitFor(() => expect(stripe.updateBillingAddress).toHaveBeenCalledWith(expect.objectContaining({ address: expect.objectContaining({ country: priced }) })));
  await waitFor(() => expect(view.container.querySelector('button[type=submit]')?.hasAttribute('disabled')).toBe(false));
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url === '/api/update-payment-metadata')).toBe(true));
  const sent = JSON.parse(fetch.mock.calls.find(([url]) => url === '/api/update-payment-metadata')![1].body as string);
  expect(sent).not.toHaveProperty('country');
  expect(sent.moduleValues.buyer).not.toHaveProperty('country');
});
