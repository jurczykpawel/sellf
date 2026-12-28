'use client';

import { useCallback, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useCaptcha } from '@/hooks/useCaptcha';
import { useTracking } from '@/hooks/useTracking';
import { validateCustomFieldDefinitions, validateCustomFieldValues } from '@/lib/validations/custom-checkout-fields';
import { submitMagicLink, magicLinkRetryAt } from '@/lib/auth/magic-link/submit';
import { shouldShowTosCheckbox } from '@/lib/checkout/tos-display';
import type { User } from '@supabase/supabase-js';
import type { Product } from '@/types';
import type { EventRegistration } from '@/lib/services/free-event-order';

/**
 * Hook for the "get product for free" flow used by checkout pages.
 *
 * Drives two interchangeable free-access paths:
 *   1. PWYW with custom_price_min = 0 (no coupon needed).
 *   2. A full-discount (100%) coupon on an otherwise paid product.
 *
 * Both paths share the same UI and user flow: for logged-in users it calls
 * `grant-access` directly, for guests it sends a magic link whose callback
 * finalises the grant.
 */
interface UseFreeAccessOptions {
  user: User | null;
  product: Product;
  collectTermsOfService: boolean;
  onAccessGranted: () => void;
  /** The guest's address: the page's one copy, which the buyer data check reads as well. */
  email: string;
  onEmailChange: (email: string) => void;
  onError: (msg: string) => void;
  /** When set, this is a full-discount coupon flow. The code is attached to
   *  the grant-access request and to the magic-link redirect URL. */
  couponCode?: string | null;
  /** Product-defined custom checkout field values (e.g. license domain) collected
   *  from the form. Retained through guest sign-in or sent to grant-access so the license
   *  carries the same claims as a paid purchase. */
  customFieldValues?: Record<string, string>;
  /** Receives per-field error codes (client or server) so the form can show them next to each field. */
  onFieldErrors?: (errors: Record<string, string>) => void;
  /** Free event date: the registration to send, or null while the form is incomplete (it shows why). */
  eventOrder?: () => EventRegistration | null;
  /** The server refused a registration: the date filled up or stopped being free. */
  onEventRefused?: (code: 'sold_out' | 'event_price_changed') => void;
}

interface UseFreeAccessReturn {
  pwywFreeEmail: string;
  setPwywFreeEmail: (email: string) => void;
  pwywFreeTermsAccepted: boolean;
  setPwywFreeTermsAccepted: (accepted: boolean) => void;
  pwywFreeLoading: boolean;
  pwywFreeMessage: { type: 'info' | 'success' | 'error'; text: string } | null;
  captcha: ReturnType<typeof useCaptcha>;
  handlePwywFreeAccess: () => Promise<void>;
  handlePwywFreeMagicLink: () => Promise<void>;
}

export function useFreeAccess({
  user,
  product,
  collectTermsOfService,
  onAccessGranted,
  email: pwywFreeEmail,
  onEmailChange: setPwywFreeEmail,
  onError,
  couponCode,
  customFieldValues,
  onFieldErrors,
  eventOrder,
  onEventRefused,
}: UseFreeAccessOptions): UseFreeAccessReturn {
  const locale = useLocale();
  const tAuth = useTranslations('auth');
  const tDemo = useTranslations('demo');
  const t = useTranslations('checkout');
  const tCompliance = useTranslations('compliance');
  const searchParams = useSearchParams();
  const { track } = useTracking();
  const captcha = useCaptcha();
  const showTos = shouldShowTosCheckbox(collectTermsOfService, !user);

  const [pwywFreeTermsAccepted, setPwywFreeTermsAccepted] = useState(false);
  const [pwywFreeLoading, setPwywFreeLoading] = useState(false);
  const [pwywFreeMessage, setPwywFreeMessage] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);

  const handlePwywFreeAccess = useCallback(async () => {
    if (!user) return;
    const registration = eventOrder?.();
    if (registration === null) return;
    setPwywFreeLoading(true);
    try {
      const hasCustomFields = !!customFieldValues && Object.keys(customFieldValues).length > 0;
      const response = await fetch(`/api/public/products/${product.slug}/grant-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(couponCode ? { couponCode } : {}),
          ...(hasCustomFields ? { customFieldValues } : {}),
          ...(registration ? { eventOrder: registration } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.fieldErrors && onFieldErrors) { onFieldErrors(data.fieldErrors); return; }
        if (data.error === 'You already have access to this product' || data.alreadyHadAccess) {
          onAccessGranted();
          return;
        }
        if (registration && (data.error === 'sold_out' || data.error === 'event_price_changed')) { onEventRefused?.(data.error); return; }
        onError(data.error || t('failedToGetAccess'));
        return;
      }
      // Analytics must never delay or block the success transition.
      void track('generate_lead', {
        value: 0,
        currency: product.currency,
        items: [{ item_id: product.id, item_name: product.canonical_name ?? product.name, price: 0, quantity: 1 }],
        userEmail: user.email || undefined,
      }).catch(() => {});
      onAccessGranted();
    } catch {
      onError(t('unexpectedError'));
    } finally {
      setPwywFreeLoading(false);
    }
  }, [user, product, couponCode, customFieldValues, track, onAccessGranted, onError, onFieldErrors, eventOrder, onEventRefused, t]);

  const handlePwywFreeMagicLink = useCallback(async () => {
    if (!pwywFreeEmail) {
      setPwywFreeMessage({ type: 'error', text: t('enterEmail') });
      captcha.reset();
      return;
    }

    if (showTos && !pwywFreeTermsAccepted) {
      setPwywFreeMessage({ type: 'error', text: tCompliance('pleaseAcceptTerms') });
      captcha.reset();
      return;
    }

    const definitions = validateCustomFieldDefinitions(product.custom_checkout_fields ?? []);
    const answers = definitions.ok ? validateCustomFieldValues(definitions.value, customFieldValues ?? {}) : null;
    if (!definitions.ok || !answers?.ok) {
      if (answers && !answers.ok) onFieldErrors?.(answers.errors);
      setPwywFreeMessage({ type: 'error', text: t('profile.fixFields') }); captcha.reset(); return;
    }

    const registration = eventOrder?.();
    if (registration === null) { captcha.reset(); return; }
    setPwywFreeLoading(true);
    setPwywFreeMessage({ type: 'info', text: t('sendingMagicLink') });
    try {
      const successUrl = searchParams.get('success_url');
      const result = await submitMagicLink({
        email: pwywFreeEmail,
        captcha,
        flow: 'free_product',
        locale,
        productSlug: product.slug,
        couponCode,
        successUrl,
        customFieldValues,
        ...(registration ? { eventOrder: registration } : {}),
      });
      if (!result.ok) {
        if (result.fieldErrors) onFieldErrors?.(result.fieldErrors);
        const text =
          result.fieldErrors
            ? t('profile.fixFields')
            : result.reason === 'demo_mode'
            ? tDemo('authBlocked')
            : result.reason === 'captcha_missing'
              ? tCompliance('securityVerificationRequired')
              : result.reason === 'invalid_email'
                ? t('invalidEmail')
                : result.reason === 'address_rate_limited'
                  ? tAuth('magicLinkAddressRateLimit', { time: magicLinkRetryAt(result.retryAfterSeconds, locale) })
                  : result.reason === 'maintenance'
                  ? t('shopMaintenance')
                  : t('unexpectedError');
        setPwywFreeMessage({ type: 'error', text });
        return;
      }
      await track('generate_lead', {
        value: 0,
        currency: product.currency,
        items: [{ item_id: product.id, item_name: product.canonical_name ?? product.name, price: 0, quantity: 1 }],
        userEmail: pwywFreeEmail,
      });
      setPwywFreeMessage({ type: 'success', text: t(registration ? 'checkEmailForEventLink' : 'checkEmailForMagicLink') });
    } catch {
      setPwywFreeMessage({ type: 'error', text: t('unexpectedError') });
    } finally {
      setPwywFreeLoading(false);
    }
  }, [customFieldValues, onFieldErrors, pwywFreeEmail, pwywFreeTermsAccepted, showTos, captcha, product, couponCode, searchParams, eventOrder, t, tCompliance, tDemo, tAuth, track, locale]);

  return {
    pwywFreeEmail,
    setPwywFreeEmail,
    pwywFreeTermsAccepted,
    setPwywFreeTermsAccepted,
    pwywFreeLoading,
    pwywFreeMessage,
    captcha,
    handlePwywFreeAccess,
    handlePwywFreeMagicLink,
  };
}
