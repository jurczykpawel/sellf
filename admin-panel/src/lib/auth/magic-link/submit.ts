import { sendMagicLinkRequest } from './client';
import type { EventRegistration } from '@/lib/services/free-event-order';
import type { MagicLinkErrorCode, MagicLinkFlow } from './types';

/**
 * Minimal captcha-state contract this module needs — satisfied by both
 * `useCaptcha()` and the payment-status page's `useTurnstile()`.
 */
export interface MagicLinkSubmitCaptcha {
  token: string | null;
  reset: () => void;
}

export interface SubmitMagicLinkInput {
  /** Absent only for a post_checkout link that names its paid order (`paymentRef`). */
  email?: string;
  paymentRef?: string;
  captcha: MagicLinkSubmitCaptcha;
  flow: MagicLinkFlow;
  redirectTo?: string;
  productSlug?: string;
  locale?: string;
  couponCode?: string | null;
  successUrl?: string | null;
  customFieldValues?: Record<string, string>;
  eventOrder?: EventRegistration;
  /** The buyer's explicit resend on the payment page. */
  resend?: boolean;
}

export type MagicLinkSubmitResult =
  | { ok: true; deferred?: true }
  | { ok: false; reason: 'captcha_missing' | MagicLinkErrorCode; fieldErrors?: Record<string, string>; retryAfterSeconds?: number; queued?: true };

/**
 * Shared client-side submit step for the four magic-link forms: checks the
 * captcha token is present, calls the server gateway, and resets the captcha
 * on any failure (its token was consumed by the failed attempt). Email
 * validation is not duplicated here — the server gateway validates it.
 */
export async function submitMagicLink(input: SubmitMagicLinkInput): Promise<MagicLinkSubmitResult> {
  if (!input.captcha.token) {
    return { ok: false, reason: 'captcha_missing' };
  }

  const result = await sendMagicLinkRequest({
    ...(input.paymentRef ? { paymentRef: input.paymentRef } : { email: input.email }),
    captchaToken: input.captcha.token,
    flow: input.flow,
    ...(input.redirectTo ? { redirectTo: input.redirectTo } : {}),
    productSlug: input.productSlug,
    locale: input.locale,
    couponCode: input.couponCode,
    successUrl: input.successUrl,
    customFieldValues: input.customFieldValues,
    ...(input.eventOrder ? { eventOrder: input.eventOrder } : {}),
    ...(input.resend ? { resend: true } : {}),
  });

  if (!result.ok) {
    input.captcha.reset();
    return { ok: false, reason: result.code, ...(result.retryAfterSeconds ? { retryAfterSeconds: result.retryAfterSeconds } : {}), ...(result.fieldErrors ? { fieldErrors: result.fieldErrors } : {}), ...(result.queued ? { queued: true as const } : {}) };
  }

  return result.deferred ? { ok: true, deferred: true } : { ok: true };
}

/** Local time a queued mail goes out (its saved due time); a missing time reads as "within a day". */
export function pendingMailTime(dueAt: string | null | undefined, locale: string): string {
  const due = dueAt ? Date.parse(dueAt) : NaN;
  return magicLinkRetryAt(Number.isNaN(due) ? undefined : Math.max(0, Math.round((due - Date.now()) / 1000)), locale);
}

/** When the address limit opens again, to the minute with the time zone (seconds would be noise). */
export function magicLinkRetryAt(seconds: number | undefined, locale: string): string {
  return new Date(Date.now() + (seconds ?? 86400) * 1000).toLocaleString(locale, {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });
}
