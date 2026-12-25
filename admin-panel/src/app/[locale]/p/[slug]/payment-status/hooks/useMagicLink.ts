import { useEffect, useState, useCallback, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { submitMagicLink, magicLinkRetryAt } from '@/lib/auth/magic-link/submit';
import { MagicLinkState, PaymentStatus, Product } from '../types';
import { SPINNER_MIN_TIME } from '../utils/helpers';

interface UseMagicLinkParams {
  paymentStatus: PaymentStatus;
  customerEmail?: string;
  sessionId?: string;
  paymentIntentId?: string;
  product: Product;
  termsAccepted: boolean;
  captchaToken: string | null;
  captchaReset: () => void;
  showInteractiveWarning: boolean;
  /**
   * The link could not be sent (not parked in the queue). The page re-reads the payment: a purchase
   * refunded or disputed meanwhile then shows its own state instead of "paid; link not sent".
   */
  onSendFailed?: () => void;
  /**
   * The page sends the first link by itself only while this purchase has none yet; on a later
   * visit the link counts as sent and only the explicit resend mails it (E3-B10, C-U7).
   */
  autoSend?: boolean;
}

export function useMagicLink({
  paymentStatus,
  customerEmail,
  sessionId,
  paymentIntentId,
  product,
  captchaToken,
  captchaReset,
  showInteractiveWarning,
  onSendFailed,
  autoSend = true,
}: UseMagicLinkParams): MagicLinkState & { sendMagicLink: () => Promise<void>; error: string | null; retryCountdown: number; deferred: boolean; resendQueued?: string } {
  const [magicLinkSent, setMagicLinkSent] = useState(!autoSend);
  const [resendQueued, setResendQueued] = useState<string>();
  // The link waits for the purchase to be stored and leaves within a minute (QA3-G U2 follow-up).
  const [deferred, setDeferred] = useState(false);
  const [sendingMagicLink, setSendingMagicLink] = useState(false);
  const [showSpinnerForMinTime, setShowSpinnerForMinTime] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [retryCountdown, setRetryCountdown] = useState(0);
  useEffect(() => {
    if (!retryCountdown) return;
    const timer = setTimeout(() => setRetryCountdown(value => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [retryCountdown]);

  const requestInFlight = useRef(false);

  const locale = useLocale();
  const tAuth = useTranslations('auth');
  const tDemo = useTranslations('demo');
  const t = useTranslations('paymentStatus');

  const sendMagicLinkInternal = useCallback(async (resend = false) => {
    // Need either sessionId (embedded checkout) or paymentIntentId (payment intent)
    const paymentId = sessionId || paymentIntentId;
    if (!customerEmail || !paymentId) return;

    if (!captchaToken || retryCountdown > 0) return;
    setError(null);
    setResendQueued(undefined);

    if (requestInFlight.current) return;
    requestInFlight.current = true;

    try {
      // The order, not the address: an anonymous visitor's page holds only a masked address (E3-B10).
      const result = await submitMagicLink({
        paymentRef: paymentId,
        captcha: { token: captchaToken, reset: captchaReset },
        flow: 'post_checkout',
        locale,
        productSlug: product.slug,
        ...(resend ? { resend: true } : {}),
      });

      if (result.ok) {
        setMagicLinkSent(true);
        setDeferred(result.deferred === true);
        setRetryCountdown(60);
        captchaReset();
        setTimeout(() => setShowSpinnerForMinTime(false), 100);
      } else {
        // Set user-friendly error message based on error code
        if (result.reason === 'demo_mode') {
          setError(tDemo('authBlocked'));
        } else if (result.reason === 'invalid_email') {
          setError(t('emailInvalidError'));
        } else if (result.reason === 'captcha_failed' || result.reason === 'captcha_missing') {
          setError(t('captchaFailedError'));
        } else if (result.queued) {
          // The server parked the link and cron delivers it, even if the buyer closes this page. Past the
          // inbox limit it can only go out when the limit resets, so the page names that time.
          if (result.retryAfterSeconds) {
            if (resend) setResendQueued(magicLinkRetryAt(result.retryAfterSeconds, locale));
            setError(t('paidLinkQueuedAfterLimit', { time: magicLinkRetryAt(result.retryAfterSeconds, locale) }));
            setRetryCountdown(result.retryAfterSeconds);
          } else {
            setError(t('paidLinkQueued'));
            setRetryCountdown(60);
          }
        } else if (result.reason === 'address_rate_limited') {
          setError(tAuth('magicLinkAddressRateLimit', { time: magicLinkRetryAt(result.retryAfterSeconds, locale) }));
          setRetryCountdown(result.retryAfterSeconds ?? 86400);
        } else if (result.reason === 'rate_limited') {
          setError(t('paidLinkRateLimitError'));
          setRetryCountdown(60);
        } else {
          setError(t('paidLinkSendError'));
          onSendFailed?.();
        }
      }
    } catch (err) {
      console.error('Exception sending magic link:', err);
      setError(t('paidLinkSendError'));
      onSendFailed?.();
    } finally {
      requestInFlight.current = false;
      setSendingMagicLink(false);
    }
  }, [locale, customerEmail, sessionId, paymentIntentId, product.slug, captchaToken, captchaReset, retryCountdown, t, tDemo, tAuth, onSendFailed]);

  // Auto-send magic link when conditions are met. Terms are always accepted
  // in checkout before reaching this page, so no terms check is needed here.
  useEffect(() => {
    const paymentId = sessionId || paymentIntentId;

    if (paymentStatus === 'magic_link_sent' &&
        customerEmail &&
        paymentId &&
        !magicLinkSent &&
        captchaToken &&
        !sendingMagicLink &&
        !error) { // Don't auto-send if there's an error
      sendMagicLinkInternal();
    }
  }, [paymentStatus, customerEmail, sessionId, paymentIntentId, magicLinkSent, sendingMagicLink, captchaToken, sendMagicLinkInternal, error]);

  const paymentId = sessionId || paymentIntentId;
  const autoSending = paymentStatus === 'magic_link_sent' && !!customerEmail && !!paymentId &&
    !!captchaToken && !magicLinkSent && !error;
  const shouldTriggerSpinner = paymentStatus === 'magic_link_sent' && !!customerEmail && !!paymentId &&
    (!!captchaToken || !showInteractiveWarning) && !magicLinkSent;
  const spinnerKey = `${paymentId}:${customerEmail}`;
  const [spinnerRequest, setSpinnerRequest] = useState<string | null>(null);
  if (shouldTriggerSpinner && spinnerRequest !== spinnerKey) {
    setSpinnerRequest(spinnerKey);
    setShowSpinnerForMinTime(true);
  }
  useEffect(() => {
    if (!showSpinnerForMinTime) return;
    const timer = setTimeout(() => setShowSpinnerForMinTime(false), SPINNER_MIN_TIME);
    return () => clearTimeout(timer);
  }, [showSpinnerForMinTime, spinnerRequest]);

  const sendMagicLink = useCallback(() => {
    if (!customerEmail || !paymentId || !captchaToken || retryCountdown > 0 || requestInFlight.current) return Promise.resolve();
    setSendingMagicLink(true);
    // The button is the buyer's explicit resend; the effect above is the automatic first send.
    return sendMagicLinkInternal(true);
  }, [customerEmail, paymentId, captchaToken, retryCountdown, sendMagicLinkInternal]);

  return {
    retryCountdown,
    resendQueued,
    sent: magicLinkSent,
    sending: sendingMagicLink || autoSending,
    showSpinnerForMinTime,
    sendMagicLink,
    error,
    deferred,
  };
}
