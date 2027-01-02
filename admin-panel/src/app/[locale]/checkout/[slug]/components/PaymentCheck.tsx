'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { LoaderCircle } from 'lucide-react';
import { forgetFinishedSession } from '@/lib/checkout/remembered-session';
import { CHECKOUT_PAYMENT_ACTION, CHECKOUT_PAYMENT_PAID, CHECKOUT_PAYMENT_PENDING } from '@/lib/checkout/request-error';
import { buildCheckoutReturnUrl } from '@/lib/checkout/return-url';
import type { CheckoutSessionIdentity } from '@/lib/checkout/session-queue';

export interface PaymentAttempt extends CheckoutSessionIdentity {
  clientSecret: string;
  code?: string;
  message?: string;
}

export function needsPaymentCheck(code?: string): boolean {
  return code === CHECKOUT_PAYMENT_ACTION || code === CHECKOUT_PAYMENT_PENDING || code === CHECKOUT_PAYMENT_PAID;
}

export function closeAttempt(productId: string, session: Omit<CheckoutSessionIdentity, 'userId'> | null,
  { cancelAction, keepalive = false }: { cancelAction: boolean; keepalive?: boolean }): Promise<Response> {
  return fetch('/api/create-payment-intent', {
    signal: AbortSignal.timeout(15_000), method: 'POST', keepalive,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId, ...(session ? { clientSecret: session.clientSecret, bindingToken: session.bindingToken, checkoutSessionId: session.checkoutSessionId } : { renewal: true }), expireOnly: true, cancelAction: cancelAction || undefined }),
  });
}

interface Props {
  productId: string;
  slug: string;
  /** No pair on this device. The buyer explicitly chose to close their pending renewal. */
  attempt: PaymentAttempt | null;
  /** `declined`: the attempt ended by itself, not because the buyer or the deadline canceled it. */
  onClosed: (declined?: boolean) => void;
}

/** An unpaid session can still settle. Poll its bound expiration request until the bank decides. */
export default function PaymentCheck({ productId, slug, attempt, onClosed }: Props) {
  const t = useTranslations('checkout');
  const renewal = useTranslations('accessRenewal');
  const [paidElsewhere, setPaidElsewhere] = useState(false);
  const locale = useLocale();
  const params = useSearchParams();
  const successUrl = attempt?.bindingToken?.startsWith('r.') ? undefined : params.get('success_url') || undefined;
  const notice = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<'waiting' | 'action' | 'restart'>(
    attempt && (!attempt.code || attempt.code === CHECKOUT_PAYMENT_ACTION) ? 'action' : 'waiting',
  );
  useEffect(() => {
    notice.current?.focus();
    const { clientSecret, bindingToken, code } = attempt ?? {};
    const paid = () => {
      if (!clientSecret) return setPaidElsewhere(true);
      const url = buildCheckoutReturnUrl({ origin: window.location.origin, productId, productSlug: slug, locale, successUrl });
      const sessionId = clientSecret.split('_secret_')[0];
      forgetFinishedSession(slug, sessionId);
      window.location.replace(url.replace('{CHECKOUT_SESSION_ID}', sessionId));
    };
    if (code === CHECKOUT_PAYMENT_PAID) return paid();
    const deadline = phase === 'action' ? Date.now() + 90_000 : Infinity;
    let generation = 0;
    let delay = 3000;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      const request = ++generation;
      const afterDeadline = Date.now() >= deadline;
      try {
        const response = await closeAttempt(productId, attempt ? { clientSecret, bindingToken } : null, { cancelAction: phase === 'restart' });
        if (request !== generation) return;
        if (response.status === 403 || (!attempt && response.status === 401)) return onClosed();
        const data = await response.json();
        if (request !== generation) return;
        if (response.status === 409 && data.code === CHECKOUT_PAYMENT_PAID) return paid();
        if (response.status === 409 && data.code === CHECKOUT_PAYMENT_ACTION) {
          setPhase(afterDeadline ? 'restart' : 'action');
        }
        if (response.status === 409 && data.code === CHECKOUT_PAYMENT_PENDING) setPhase('waiting');
        if (response.ok && data.success === true) return onClosed(phase !== 'restart');
      } catch { /* A lost response leaves the outcome unknown. */ }
      if (request === generation) {
        const remaining = deadline - Date.now();
        timer = setTimeout(check, afterDeadline ? delay : Math.min(delay, Math.max(0, remaining)));
        delay = Math.min(delay * 2, 30000);
      }
    }
    function stop() {
      generation++;
      clearTimeout(timer);
    }
    function onVisibilityChange() {
      stop();
      if (!document.hidden) void check();
    }
    if (phase === 'restart' || !attempt) void check();
    else {
      document.addEventListener('visibilitychange', onVisibilityChange);
      if (!document.hidden) timer = setTimeout(check, delay);
    }
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [phase, productId, slug, attempt, onClosed, locale, successUrl]);

  if (paidElsewhere) return <div role="status" className="space-y-4 text-sf-heading">
    <p>{renewal('paid')}</p>
    <a className="text-sf-accent underline" href={`/${locale}/my-products`}>{renewal('back')}</a>
  </div>;
  return (
    <div ref={notice} role="status" tabIndex={-1} className="rounded-2xl border border-sf-border bg-sf-raised p-5 sm:p-6 outline-none">
      <div className="flex items-center gap-3">
        <LoaderCircle aria-hidden className="size-6 shrink-0 text-sf-accent motion-safe:animate-spin" />
        <h2 className="text-xl font-semibold text-sf-heading">{t('checkingPayment')}</h2>
      </div>
      <p className="mt-3 leading-relaxed text-sf-body">{t(phase === 'restart' ? 'cancelingPaymentNote' : 'checkingPaymentNote')}</p>
      {phase === 'action' && (
        <>
          <p className="mt-2 text-sm text-sf-body">{t('bankApprovalNote')}</p>
          <button type="button" className="mt-4 rounded-full border border-sf-border px-5 py-3 font-medium text-sf-heading hover:bg-sf-base"
            onClick={() => setPhase('restart')}>{t('startOver')}</button>
        </>
      )}
    </div>
  );
}
