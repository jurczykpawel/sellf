import { readBrowserAttribution } from '@/lib/attribution/browser';
import type { EventRegistration } from '@/lib/services/free-event-order';
import type { MagicLinkErrorCode, MagicLinkFlow, MagicLinkResult } from './types';

export interface MagicLinkClientRequest {
  /** Absent only for a post_checkout link that names its paid order (`paymentRef`). */
  email?: string;
  paymentRef?: string;
  captchaToken: string | null;
  flow: MagicLinkFlow;
  redirectTo?: string;
  productSlug?: string;
  locale?: string;
  couponCode?: string | null;
  successUrl?: string | null;
  customFieldValues?: Record<string, string>;
  eventOrder?: EventRegistration;
  resend?: boolean;
}

const KNOWN_ERROR_CODES: readonly MagicLinkErrorCode[] = [
  'demo_mode',
  'invalid_request',
  'captcha_failed',
  'invalid_email',
  'rate_limited',
  'address_rate_limited',
  'send_failed',
  'maintenance',
];

function isKnownErrorCode(code: unknown): code is MagicLinkErrorCode {
  return typeof code === 'string' && (KNOWN_ERROR_CODES as readonly string[]).includes(code);
}

function isFieldErrors(value: unknown): value is Record<string, string> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(entry => typeof entry === 'string');
}

export async function sendMagicLinkRequest(req: MagicLinkClientRequest): Promise<MagicLinkResult> {
  const body: Record<string, unknown> = {
    ...(req.paymentRef ? { paymentRef: req.paymentRef } : { email: req.email }),
    captchaToken: req.captchaToken,
    flow: req.flow,
  };
  if (req.locale != null) body.locale = req.locale;
  if (req.redirectTo != null) body.redirectTo = req.redirectTo;
  if (req.productSlug != null) body.productSlug = req.productSlug;
  if (req.couponCode != null) body.couponCode = req.couponCode;
  if (req.successUrl != null) body.successUrl = req.successUrl;
  if (req.customFieldValues !== undefined) body.customFieldValues = req.customFieldValues;
  if (req.eventOrder !== undefined) body.eventOrder = req.eventOrder;
  if (req.resend) body.resend = true;
  // Free signup: the purchase source travels with the magic link request (@see lib/attribution).
  if (req.flow === 'free_product') {
    const attribution = await readBrowserAttribution();
    if (attribution) body.attribution = attribution;
  }

  try {
    const response = await fetch('/api/auth/magic-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await response.json();

    if (response.ok) return json?.deferred === true ? { ok: true, deferred: true } : { ok: true };
    if (isKnownErrorCode(json?.code)) {
      const fieldErrors = isFieldErrors(json.fieldErrors) ? json.fieldErrors : undefined;
      return { ok: false, code: json.code, ...(Number.isInteger(json.retryAfterSeconds) && json.retryAfterSeconds > 0 && json.retryAfterSeconds <= 86400 ? { retryAfterSeconds: json.retryAfterSeconds } : {}), ...(fieldErrors ? { fieldErrors } : {}), ...(json.queued === true ? { queued: true as const } : {}) };
    }
    return { ok: false, code: 'send_failed' };
  } catch {
    return { ok: false, code: 'send_failed' };
  }
}
