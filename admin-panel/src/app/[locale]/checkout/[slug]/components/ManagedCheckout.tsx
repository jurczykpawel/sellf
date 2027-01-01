'use client';

/**
 * Payment step of a Managed Payments product: what Sellf collects is checked and saved by one request, which then
 * opens Stripe's embedded page here. Going back closes that session; the fields above stay as typed.
 * @see docs/agents/features/order-placement-and-checkout.md ("Tryb płatności")
 */
import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from '@stripe/react-stripe-js';
import type { Stripe } from '@stripe/stripe-js';
import type { CheckoutAmounts } from '@/lib/orders/checkout-order';
import TermsCheckbox from '@/components/TermsCheckbox';
import { CHECKOUT_EXPIRED } from '@/lib/checkout/request-error';
import { isValidEmailFormat } from '@/lib/validations/email-format';
import { SALE_UNITS_CODE } from '@/lib/checkout/sale-units';
import type { ManagedSession } from '@/lib/checkout/remembered-session';
import { forgetFinishedSession, managedSessionKey, readManagedSession } from '@/lib/checkout/remembered-session';
import type { PaymentAttempt } from './PaymentCheck';
import { closeAttempt, needsPaymentCheck } from './PaymentCheck';

function store(slug: string, value: ManagedSession | null) {
  try {
    if (value) window.localStorage.setItem(managedSessionKey(slug), JSON.stringify(value));
    else window.localStorage.removeItem(managedSessionKey(slug));
  } catch { /* Storage may be disabled. */ }
}

export interface ManagedRefusal {
  error?: string; code?: string; left?: number;
  details?: Record<string, string>; errors?: { field: string; code: string }[];
}

interface ManagedCheckoutProps {
  productId: string;
  slug: string;
  userId: string | null;
  stripe: Promise<Stripe | null> | null;
  disabled: boolean;
  /** A guest with a discount code gives the address the code's limits are counted for. */
  askEmail: boolean;
  email: string;
  onEmailChange: (value: string) => void;
  askTerms: boolean;
  termsAccepted: boolean;
  onTermsChange: (value: boolean) => void;
  /** Checks what the page can check itself; false keeps the buyer on the order. */
  validate: () => boolean;
  buildBody: () => Promise<Record<string, unknown>>;
  onPaymentCheck?: (attempt: PaymentAttempt) => void;
  onRefused: (refusal: ManagedRefusal) => void;
  onFreeAccess: () => void;
  onOrder: (order: CheckoutAmounts | null) => void;
  children?: React.ReactNode;
}

export default function ManagedCheckout(props: ManagedCheckoutProps) {
  const { productId, slug, userId, stripe, disabled } = props;
  const t = useTranslations('checkout.managed');
  const checkout = useTranslations('checkout');
  const [session, setSession] = useState<ManagedSession | null>(null);
  const clientSecret = session?.clientSecret;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailInvalid, setEmailInvalid] = useState(false);
  const options = useMemo(() => ({ clientSecret }), [clientSecret]);

  const post = (body: Record<string, unknown>) => fetch('/api/create-payment-intent', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ productId, ...body }),
  });

  async function open(event: React.FormEvent) {
    event.preventDefault();
    const badEmail = props.askEmail && !isValidEmailFormat(props.email.trim());
    setEmailInvalid(badEmail);
    if (!props.validate() || badEmail || busy) return;
    setBusy(true);
    setError(null);
    try {
      const previous = readManagedSession(slug, userId);
      const response = await post({ ...await props.buildBody(),
        clientSecret: previous?.clientSecret, bindingToken: previous?.bindingToken });
      const data = await response.json().catch(() => ({})) as ManagedRefusal & CheckoutAmounts & { clientSecret?: string; bindingToken?: string; freeAccess?: boolean; cardSession?: { clientSecret: string; bindingToken: string } };
      if (response.ok && data.freeAccess) return props.onFreeAccess();
      if (!response.ok || !data.clientSecret || !data.bindingToken) {
        const attempt = data.cardSession ?? previous;
        if (attempt && response.status === 409 && needsPaymentCheck(data.code)) {
          return props.onPaymentCheck?.({ ...attempt, userId, code: data.code });
        }
        // A stored session the server no longer accepts must not block the next try.
        if (previous && [403, 404].includes(response.status)) store(slug, null);
        props.onRefused(data);
        // Sold-out sale units are not a failed payment: the page shows the new price and the buyer goes on.
        setError(data.code === SALE_UNITS_CODE ? null
          : data.code === CHECKOUT_EXPIRED.code ? checkout('sessionExpired')
          : data.code?.startsWith('MANAGED_') && data.error ? data.error
          : data.details || data.errors ? t('fixFields') : t('failed'));
        return;
      }
      const opened = { clientSecret: data.clientSecret, bindingToken: data.bindingToken, userId };
      store(slug, opened);
      props.onOrder(data);
      setSession(opened);
    } catch {
      setError(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  async function back() {
    setBusy(true);
    setError(null);
    try {
      if (!session) return;
      const { clientSecret, bindingToken } = session;
      const response = await closeAttempt(productId, { clientSecret, bindingToken }, { cancelAction: true });
      if (response.status === 409) {
        const { code } = await response.json();
        if (needsPaymentCheck(code)) return props.onPaymentCheck?.({ ...session, code });
      }
      if (!response.ok && response.status !== 403) throw new Error('Unable to close the payment');
      forgetFinishedSession(slug, clientSecret.split('_secret_')[0]);
      props.onOrder(null);
      setSession(null);
    } catch {
      setError(t('backFailed'));
    } finally {
      setBusy(false);
    }
  }

  if (clientSecret) {
    return (
      <div data-testid="managed-payment" className="mt-4">
        <button type="button" onClick={back} disabled={busy} className="mb-3 text-sm text-sf-accent underline underline-offset-2 disabled:opacity-50">
          ← {t('back')}
        </button>
        {error && <p role="alert" className="mb-3 text-sm text-sf-danger">{error}</p>}
        <h3 className="mb-2 font-semibold text-sf-heading">{t('payment')}</h3>
        <EmbeddedCheckoutProvider key={clientSecret} stripe={stripe} options={options}>
          <EmbeddedCheckout />
        </EmbeddedCheckoutProvider>
        <p className="mt-3 text-sm text-sf-muted">{t('backNote')}</p>
      </div>
    );
  }

  return (
    <form onSubmit={open} noValidate className="mt-4 space-y-4">
      {props.askEmail && (
        <label className="block text-sm text-sf-body">
          {t('email')}
          <input type="email" id="managed-email" autoComplete="email" required maxLength={254} value={props.email}
            aria-invalid={emailInvalid} onChange={e => props.onEmailChange(e.target.value)}
            className="mt-1 block w-full rounded-lg border border-sf-border bg-sf-input px-3 py-2.5 text-sf-heading" />
          {emailInvalid && <span role="alert" className="text-sf-danger">{t('emailInvalid')}</span>}
        </label>
      )}
      {props.children}
      {props.askTerms && <TermsCheckbox checked={props.termsAccepted} onChange={props.onTermsChange} />}
      {error && <p role="alert" className="text-sm text-sf-danger">{error}</p>}
      <button type="submit" disabled={disabled || busy || !stripe}
        className="w-full rounded-xl bg-sf-accent-bg px-6 py-4 font-semibold text-white disabled:opacity-50">
        {error ? t('retry') : t('proceed')}
      </button>
      <p className="text-center text-sm text-sf-muted">{t('note')}</p>
      <p className="text-center text-sm text-sf-muted">{t('priceNote')}</p>
    </form>
  );
}
