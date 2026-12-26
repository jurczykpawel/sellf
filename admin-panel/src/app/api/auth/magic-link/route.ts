import { NextResponse } from 'next/server';

import { getLoginReturnPath } from '@/lib/auth/magic-link-redirect';
import { deviceBindingFromRequest } from '@/lib/auth/magic-link/device-binding';
import { requestMagicLink } from '@/lib/auth/magic-link/request';
import { MAGIC_LINK_FLOWS, PAYMENT_REF_PATTERN } from '@/lib/auth/magic-link/types';
import type { MagicLinkErrorCode, MagicLinkFlow } from '@/lib/auth/magic-link/types';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { isSafeRedirectUrl } from '@/lib/validations/redirect';
import { isSessionWriteAllowed } from '@/lib/security/session-write-guard';
import { attributionRequestContext, storeFreeCheckoutAttribution } from '@/lib/attribution/store';
import { createAdminClient } from '@/lib/supabase/admin';
import { eventRegistrationSchema } from '@/lib/services/free-event-order';
import type { EventRegistration } from '@/lib/services/free-event-order';
import { getClientIp, rateLimitSource } from '@/lib/security/client-ip';

const ALLOWED_KEYS = new Set([
  'redirectTo',
  'email',
  'captchaToken',
  'flow',
  'productSlug',
  'locale',
  'couponCode',
  'successUrl',
  'customFieldValues',
  'eventOrder',
  'attribution',
  'resend',
  'paymentRef',
]);

const PRODUCT_SLUG_REGEX = /^[a-zA-Z0-9_-]{1,100}$/;

interface ParsedRequest {
  email?: string;
  paymentRef?: string;
  captchaToken: string | null | undefined;
  flow: MagicLinkFlow;
  redirectTo?: string;
  productSlug?: string;
  locale?: string;
  couponCode?: string;
  successUrl?: string;
  customFieldValues?: Record<string, string>;
  eventOrder?: EventRegistration;
  attribution?: unknown;
  resend?: true;
}

function badRequest(): NextResponse {
  return NextResponse.json({ ok: false, code: 'invalid_request' satisfies MagicLinkErrorCode }, { status: 400 });
}

function isFlow(value: unknown): value is MagicLinkFlow {
  return typeof value === 'string' && (MAGIC_LINK_FLOWS as readonly string[]).includes(value);
}

function parseBody(body: unknown): ParsedRequest | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;

  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) return null;
  }

  const { email, captchaToken, flow, productSlug, couponCode, successUrl, redirectTo, locale, customFieldValues, attribution, resend, paymentRef, eventOrder } = record;
  const registration = eventOrder === undefined ? undefined : eventRegistrationSchema.safeParse(eventOrder);
  if (registration && (flow !== 'free_product' || !registration.success)) return null;
  if (resend !== undefined && (resend !== true || flow !== 'post_checkout')) return null;
  if (redirectTo !== undefined && (typeof redirectTo !== 'string' || !getLoginReturnPath(redirectTo))) return null;

  // A post-payment link names its paid order or an address, never both (E3-B10).
  if (paymentRef !== undefined) {
    if (flow !== 'post_checkout' || email !== undefined || typeof paymentRef !== 'string' || !PAYMENT_REF_PATTERN.test(paymentRef)) return null;
  } else if (typeof email !== 'string' || email.length === 0 || email.length > 254) return null;
  if (captchaToken !== undefined && captchaToken !== null && typeof captchaToken !== 'string') return null;
  if (!isFlow(flow)) return null;
  if (customFieldValues !== undefined && (flow !== 'free_product' || !customFieldValues || typeof customFieldValues !== 'object' || Array.isArray(customFieldValues) || Object.keys(customFieldValues).length > 20 || Object.values(customFieldValues).some(value => typeof value !== 'string' || value.length > 5000))) return null;
  if (locale !== undefined && locale !== 'en' && locale !== 'pl') return null;

  let parsedProductSlug: string | undefined;
  if (productSlug !== undefined) {
    if (typeof productSlug !== 'string' || !PRODUCT_SLUG_REGEX.test(productSlug)) return null;
    parsedProductSlug = productSlug;
  }

  let parsedCouponCode: string | undefined;
  if (couponCode !== undefined) {
    if (typeof couponCode !== 'string' || couponCode.length > 64) return null;
    parsedCouponCode = couponCode;
  }

  let parsedSuccessUrl: string | undefined;
  if (successUrl !== undefined) {
    if (typeof successUrl !== 'string' || successUrl.length > 2048 || !isSafeRedirectUrl(successUrl)) return null;
    parsedSuccessUrl = successUrl;
  }

  return {
    ...(typeof paymentRef === 'string' ? { paymentRef } : { email: email as string }),
    captchaToken: captchaToken as string | null | undefined,
    flow,
    ...(redirectTo ? { redirectTo: redirectTo as string } : {}),
    productSlug: parsedProductSlug,
    locale,
    couponCode: parsedCouponCode,
    successUrl: parsedSuccessUrl,
    ...(customFieldValues !== undefined ? { customFieldValues: customFieldValues as Record<string, string> } : {}),
    ...(registration?.success ? { eventOrder: registration.data } : {}),
    ...(flow === 'free_product' && attribution && typeof attribution === 'object' && !Array.isArray(attribution) ? { attribution } : {}),
    ...(resend === true ? { resend: true as const } : {}),
  };
}

const STATUS_BY_CODE: Record<MagicLinkErrorCode, number> = {
  demo_mode: 403,
  invalid_request: 400,
  captcha_failed: 400,
  invalid_email: 400,
  rate_limited: 429,
  address_rate_limited: 429,
  send_failed: 502,
  maintenance: 503,
};

export async function POST(request: Request) {
  // The request binds the link to this browser's cookie: only the shop's own pages may send it.
  if (!isSessionWriteAllowed(request)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let rawBody: unknown;
  try {
    rawBody = await readJsonBody(request);
  } catch (err) {
    if (err instanceof ApiPayloadTooLargeError) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }
    return badRequest();
  }

  const parsed = parseBody(rawBody);
  if (!parsed) return badRequest();

  const result = await requestMagicLink({
    email: parsed.email,
    ...(parsed.paymentRef ? { paymentRef: parsed.paymentRef } : {}),
    captchaToken: parsed.captchaToken,
    flow: parsed.flow,
    ...(parsed.redirectTo ? { redirectTo: parsed.redirectTo } : {}),
    productSlug: parsed.productSlug,
    ...(parsed.locale ? { locale: parsed.locale } : {}),
    couponCode: parsed.couponCode,
    successUrl: parsed.successUrl,
    customFieldValues: parsed.customFieldValues,
    ...(parsed.eventOrder ? { eventOrder: { ...parsed.eventOrder, ip: rateLimitSource(getClientIp(request)) } } : {}),
    ...(parsed.resend ? { resend: true } : {}),
    deviceBinding: deviceBindingFromRequest(request.headers),
  });

  if (result.ok) {
    // Guest free signup: the grant happens after the link is used; keep the source until then.
    if (parsed.attribution && parsed.productSlug) {
      await storeFreeCheckoutAttribution(createAdminClient(), parsed.productSlug, result.grantRequestId,
        parsed.attribution, await attributionRequestContext(request.headers));
    }
    return NextResponse.json(result.deferred ? { ok: true, deferred: true } : { ok: true });
  }
  return NextResponse.json(result, { status: STATUS_BY_CODE[result.code], ...(result.retryAfterSeconds ? { headers: { 'Retry-After': String(result.retryAfterSeconds) } } : {}) });
}
