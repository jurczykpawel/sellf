'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { LoaderCircle } from 'lucide-react';
import { CHECKOUT_PAYMENT_PAID, CHECKOUT_PAYMENT_PENDING } from '@/lib/checkout/request-error';
import { buildCheckoutReturnUrl } from '@/lib/checkout/return-url';
import type { CheckoutSessionIdentity } from '@/lib/checkout/session-queue';

export interface PaymentAttempt extends CheckoutSessionIdentity {
  clientSecret: string;
  code?: string;
}

export function needsPaymentCheck(code?: string): boolean {
  return code === CHECKOUT_PAYMENT_PENDING || code === CHECKOUT_PAYMENT_PAID;
}

export function closeAttempt(productId: string, session: CheckoutSessionIdentity, keepalive = false): Promise<Response> {
  return fetch('/api/create-payment-intent', {
    signal: AbortSignal.timeout(15_000), method: 'POST', keepalive,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId, ...session, expireOnly: true }),
  });
}

interface Props {
  productId: string;
  slug: string;
  attempt: PaymentAttempt;
  onClosed: () => void;
}

/** An unpaid session can still settle. Poll its bound expiration request until the bank decides. */
export default function PaymentCheck({ productId, slug, attempt, onClosed }: Props) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  const successUrl = useSearchParams().get('success_url') || undefined;
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    notice.current?.focus();
    const { clientSecret, bindingToken, code } = attempt;
    const paid = () => {
      const url = buildCheckoutReturnUrl({ origin: window.location.origin, productId, productSlug: slug, locale, successUrl });
      window.location.replace(url.replace('{CHECKOUT_SESSION_ID}', clientSecret.split('_secret_')[0]));
    };
    if (code === CHECKOUT_PAYMENT_PAID) return paid();
    let stopped = false;
    let delay = 3000;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const response = await closeAttempt(productId, { clientSecret, bindingToken });
        const data = await response.json();
        if (stopped) return;
        if (response.status === 409 && data.code === CHECKOUT_PAYMENT_PAID) return paid();
        if (response.ok && data.success === true) return onClosed();
      } catch { /* A lost response leaves the outcome unknown. */ }
      if (!stopped) {
        timer = setTimeout(check, delay);
        delay = Math.min(delay * 2, 30000);
      }
    }
    if (code === CHECKOUT_PAYMENT_PENDING) timer = setTimeout(check, delay);
    else void check();
    return () => { stopped = true; clearTimeout(timer); };
  }, [productId, slug, attempt, onClosed, locale, successUrl]);

  return (
    <div ref={notice} role="status" tabIndex={-1} className="rounded-2xl border border-sf-border bg-sf-raised p-5 sm:p-6 outline-none">
      <div className="flex items-center gap-3">
        <LoaderCircle aria-hidden className="size-6 shrink-0 text-sf-accent motion-safe:animate-spin" />
        <h2 className="text-xl font-semibold text-sf-heading">{t('checkingPayment')}</h2>
      </div>
      <p className="mt-3 leading-relaxed text-sf-body">{t('checkingPaymentNote')}</p>
    </div>
  );
}
