'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Confetti from 'react-confetti';
import { useTranslations } from 'next-intl';
import { usePaymentStatus } from '../hooks';
import { PaymentStatusViewProps } from '../types';
import ManagedSaleNote from './ManagedSaleNote';
import { getStatusInfo } from '../utils/helpers';
import { forgetFinishedSession } from '@/lib/checkout/remembered-session';
import { useTracking } from '@/hooks/useTracking';
import { generatePurchaseEventId } from '@/lib/tracking/types';
import {
  ErrorStatus,
  ProcessingStatus,
  SuccessStatus,
  MagicLinkStatus,
  PaymentStatusLayout,
} from './';

export default function PaymentStatusView({
  product,
  accessGranted,
  errorMessage,
  paymentStatus,
  customerEmail,
  customerEmailMasked = false,
  managedSale = false,
  sessionId,
  paymentIntentId,
  redirectUrl,
  purchase,
  autoSendMagicLink,
  autoRefresh = false,
}: PaymentStatusViewProps) {
  const t = useTranslations('paymentStatus');
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState(false);
  const router = useRouter();
  useEffect(() => {
    if (paymentStatus !== 'received' && !autoRefresh) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [paymentStatus, autoRefresh, router]);
  useEffect(() => {
    if (sessionId && ['completed', 'magic_link_sent', 'guest_purchase', 'disputed', 'refunded'].includes(paymentStatus)) {
      forgetFinishedSession(product.slug, sessionId);
    }
  }, [product.slug, sessionId, paymentStatus]);
  const refreshPayment = useCallback(() => router.refresh(), [router]);
  const { track } = useTracking();
  const purchaseTracked = useRef(false);

  const {
    countdown,
    windowDimensions,
    terms,
    turnstile,
    magicLink,
  } = usePaymentStatus({
    paymentStatus,
    customerEmail,
    sessionId,
    paymentIntentId,
    product,
    accessGranted,
    redirectUrl,
    disableAutoRedirect: !redirectUrl,
    // A failed link re-verifies the payment: a refund made meanwhile shows the refunded state.
    onSendFailed: refreshPayment,
    autoSendMagicLink,
  });

  const statusInfo = getStatusInfo(paymentStatus, t);

  // Track purchase event when payment is successful
  useEffect(() => {
    if (purchaseTracked.current) return;

    // Fire purchase event for completed or magic_link_sent (guest purchase) status
    const isSuccessfulPurchase =
      (paymentStatus === 'completed' && accessGranted) ||
      paymentStatus === 'magic_link_sent';

    // An amount that cannot be read is not replaced by the list price; the server event carries it.
    if (!isSuccessfulPurchase || !purchase) return;

    purchaseTracked.current = true;

    // Deterministic event ID for Facebook dedup with server-side (Stripe webhook)
    const stripeId = purchase.eventRef || sessionId || paymentIntentId;
    const transactionId = stripeId || `txn_${Date.now()}`;
    const purchaseEventId = stripeId ? generatePurchaseEventId(stripeId) : undefined;

    track('purchase', {
      transactionId,
      value: purchase.value,
      currency: purchase.currency,
      items: [{
        item_id: product.id,
        item_name: product.canonical_name ?? product.name,
        price: purchase.value,
        quantity: 1,
      }],
      // A masked address is for display only; the server-side purchase event carries the real one.
      userEmail: customerEmailMasked ? undefined : customerEmail || undefined,
    }, purchaseEventId);
  }, [paymentStatus, accessGranted, product, purchase, sessionId, paymentIntentId, customerEmail, customerEmailMasked, track]);

  if (paymentStatus === 'account_mismatch') {
    return <PaymentStatusLayout product={product} statusInfo={statusInfo}>
      <p className="text-sf-body mb-6">{t('differentAccountDetails')}</p>
      <button disabled={switching} className="bg-sf-accent-bg text-white rounded-full px-6 py-3 disabled:opacity-50" onClick={async () => {
        setSwitching(true); setSwitchError(false);
        try {
          const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnUrl: window.location.pathname + window.location.search }) });
          if (!response.ok) throw new Error('Logout unavailable');
          localStorage.removeItem('sf_role');
          window.location.reload();
        } catch { setSwitching(false); setSwitchError(true); }
      }}>{t('signOutAndContinue')}</button>
      {switchError && <p role="alert">{t('verificationFailed')}</p>}
    </PaymentStatusLayout>;
  }

  if (paymentStatus === 'disputed') {
    return <PaymentStatusLayout product={product} statusInfo={statusInfo}><p className="text-sf-body">{t('paymentDisputedDetails')}</p></PaymentStatusLayout>;
  }

  if (paymentStatus === 'refunded') {
    return <PaymentStatusLayout product={product} statusInfo={statusInfo}><p className="text-sf-body">{t('paymentRefundedDetails')}</p></PaymentStatusLayout>;
  }

  if (paymentStatus === 'data_error') {
    return (
      <PaymentStatusLayout product={product} statusInfo={statusInfo}>
        <p className="text-sf-body">{t('orderNeedsReviewDetails')}</p>
        <code className="block break-all text-sm">{sessionId || paymentIntentId}</code>
      </PaymentStatusLayout>
    );
  }

  // Handle error states first
  if (errorMessage && (paymentStatus === 'failed' || paymentStatus === 'expired')) {
    return (
      <PaymentStatusLayout product={product} statusInfo={statusInfo}>
        <ErrorStatus product={product} errorMessage={errorMessage} />
      </PaymentStatusLayout>
    );
  }

  // Handle processing state
  if (paymentStatus === 'processing' || paymentStatus === 'received') {
    return (
      <PaymentStatusLayout product={product} statusInfo={statusInfo}>
        <ProcessingStatus received={paymentStatus === 'received'} />
      </PaymentStatusLayout>
    );
  }

  // Handle success state — server decides accessGranted; client auth is only
  // used downstream to pick between "go to product" and "send magic link" CTAs.
  if (paymentStatus === 'completed' && accessGranted) {
    return (
      <>
        {/* Full-page confetti overlay */}
        {windowDimensions.width > 0 && (
          <div className="fixed inset-0 pointer-events-none z-50">
            <Confetti
              width={windowDimensions.width}
              height={windowDimensions.height}
              recycle={false}
              numberOfPieces={800}
              gravity={0.25}
              initialVelocityX={{ min: -10, max: 10 }}
              initialVelocityY={{ min: -20, max: 5 }}
            />
          </div>
        )}
        <PaymentStatusLayout
          product={product}
          statusInfo={statusInfo}
        >
          <SuccessStatus
            product={product}
            windowDimensions={windowDimensions}
            countdown={countdown}
            redirecting={!!redirectUrl}
          />
          {managedSale && <ManagedSaleNote />}
        </PaymentStatusLayout>
      </>
    );
  }

  // Handle magic link flow (guest purchase)
  if (paymentStatus === 'magic_link_sent' || paymentStatus === 'guest_purchase') {
    // Show OTO first for guests, then magic link after skip or OTO expiry
    return (
      <>
        {/* Full-page confetti overlay for successful payment */}
        {windowDimensions.width > 0 && (
          <div className="fixed inset-0 pointer-events-none z-50">
            <Confetti
              width={windowDimensions.width}
              height={windowDimensions.height}
              recycle={false}
              numberOfPieces={800}
              gravity={0.25}
              initialVelocityX={{ min: -10, max: 10 }}
              initialVelocityY={{ min: -20, max: 5 }}
            />
          </div>
        )}

        <PaymentStatusLayout
          product={product}
          statusInfo={statusInfo}
        >
          <MagicLinkStatus
            product={product}
            customerEmail={customerEmail}
            magicLinkSent={magicLink.sent}
            resendQueued={magicLink.resendQueued}
            linkDeferred={magicLink.deferred}
            termsAccepted={terms.accepted}
            captchaToken={turnstile.token}
            captchaError={turnstile.error}
            captchaTimeout={turnstile.timeout}
            showInteractiveWarning={turnstile.showInteractiveWarning}
            magicLinkError={magicLink.error}
            retryCountdown={magicLink.retryCountdown}
            sending={magicLink.sending}
            onTermsAccept={terms.acceptTerms}
            onCaptchaSuccess={turnstile.setToken}
            onCaptchaError={turnstile.setError}
            onCaptchaTimeout={() => turnstile.setTimeout(true)}
            onBeforeInteractive={() => turnstile.setShowInteractiveWarning(true)}
            onAfterInteractive={() => turnstile.setShowInteractiveWarning(false)}
            sendMagicLink={magicLink.sendMagicLink}
            redirectUrl={redirectUrl}
            countdown={countdown}
          />
          {managedSale && <ManagedSaleNote />}
        </PaymentStatusLayout>
      </>
    );
  }

  // Fallback to error state
  return (
    <PaymentStatusLayout product={product} statusInfo={statusInfo}>
      <ErrorStatus 
        product={product} 
        errorMessage={errorMessage || `Unknown payment status: ${paymentStatus}`} 
      />
    </PaymentStatusLayout>
  );
}
