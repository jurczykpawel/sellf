import 'server-only';

import { eventMailForSlug } from '@/lib/events/mail';
import { isDemoMode } from '@/lib/demo-guard';
import { DisposableEmailService } from '@/lib/services/disposable-email';
import { verifyCaptchaToken } from '@/lib/captcha/verify';
import { getSellfBaseUrl } from '@/lib/embed/checkout-embed';
import {
  buildFreeProductMagicLinkRedirect,
  buildLoginMagicLinkRedirect,
  buildPostCheckoutMagicLinkRedirect,
  getLoginReturnPath,
} from '@/lib/auth/magic-link-redirect';
import { checkRateLimit, getRateLimitIdentifier } from '@/lib/rate-limiting';
import { createAdminClient } from '@/lib/supabase/admin';
import { localizedProductName } from '@/lib/products/localized-read';
import type { EventRegistration } from '@/lib/services/free-event-order';
import { prepareFreeGrantRequest } from '@/lib/services/free-grant-context';

import { allowMailToAddress, allowOrderMailToAddress, addressMailRetryAfterSeconds } from './address-limit';
import { readBuyerEmailPolicy } from './buyer-email-policy';
import { deliverMagicLink } from './deliver';
import { withDeviceBinding } from './device-binding';
import { separateLicenseLink } from './license-link';
import { resolvePaymentRefBuyer } from './payment-ref';
import { ADDRESS_LIMIT_CODE, markPostCheckoutMailSent, PURCHASE_PENDING_CODE, queueAuthMailRetry } from './retry';
import type { AuthMailRetryKind } from './retry';
import type { MagicLinkFlow, MagicLinkResult } from './types';

export interface MagicLinkRequestInput {
  /** Absent only for a post_checkout link that names its paid order in `paymentRef`. */
  email?: string;
  /** post_checkout: the paid order (Checkout Session or PaymentIntent id); its stored address is used. */
  paymentRef?: string;
  captchaToken: string | null | undefined;
  flow: MagicLinkFlow;
  redirectTo?: string;
  productSlug?: string;
  locale?: string;
  couponCode?: string;
  successUrl?: string;
  customFieldValues?: Record<string, string>;
  /** free_product: a registration for a free event date (@see lib/services/free-event-order.ts). */
  eventOrder?: EventRegistration & { ip: string };
  /** post_checkout: the buyer clicked "Resend login link" (not the page's automatic send). */
  resend?: boolean;
  /** Hash of the requesting browser's device cookie; the link then signs that browser in without a click.
   *  A link for a named order ignores it and uses the hash saved with the order. */
  deviceBinding?: string;
}

export interface SendTrustedMagicLinkInput {
  transactionalOnly?: boolean;
  paidTransferAccess?: true;
  freeGrant?: { productSlug: string; locale?: string; couponCode?: string; successUrl?: string; customFieldValues?: Record<string, string>; eventOrder?: EventRegistration & { ip: string } };
  email: string;
  redirectTo: string;
  data?: Record<string, string | Record<string, string>>;
  /** Purchase mails the buyer must get even if the auth mailer refuses now: parked and retried by cron. */
  retry?: AuthMailRetryKind;
  /** An explicit resend: a refused link is parked even after an earlier delivery (limits unchanged). */
  resend?: boolean;
  /** A mail about an order: counted apart from sign-in links. */
  orderMail?: true;
  /** A visitor asked for this mail: it also counts against their network's share of the inbox limit. */
  visitorRequest?: boolean;
  /** Hash of the requesting browser's device cookie, added to the delivered link only (never to the retry queue). */
  deviceBinding?: string;
}

/**
 * Delivers a magic link for a caller that has already proven trust through
 * another mechanism (a completed Stripe payment, an already-passed captcha
 * check upstream). The inbox limit protects reloadable requests. Booked guest
 * transfers use the order's durable notice reservation and Supabase Auth's limits.
 */
export async function sendTrustedMagicLink(input: SendTrustedMagicLinkInput): Promise<MagicLinkResult> {
  if (isDemoMode()) return { ok: false, code: 'demo_mode' };
  // Templates append &token_hash: require our absolute, same-instance callback
  // with a query before asking Supabase to deliver it. The operator must also
  // allow SITE_URL/auth/callback in Supabase Auth's redirect URL configuration.
  try {
    const redirect = new URL(input.redirectTo);
    const returnPaths = redirect.searchParams.getAll('redirect_to');
    if (returnPaths.length > 1 || (returnPaths.length === 1 && !getLoginReturnPath(returnPaths[0]))) {
      return { ok: false, code: 'invalid_request' };
    }
    if (redirect.origin !== getSellfBaseUrl() || redirect.pathname !== '/auth/callback' || !redirect.search) {
      return { ok: false, code: 'invalid_request' };
    }
  } catch {
    return { ok: false, code: 'invalid_request' };
  }
  if (input.retry === 'post_checkout' && input.data?.purchase_mail_pending === 'true') {
    const pending = await queueAuthMailRetry({ email: input.email.trim().toLowerCase(), redirectTo: input.redirectTo, data: input.data, kind: input.retry, code: PURCHASE_PENDING_CODE, reopenSent: input.resend });
    return !pending.ok && pending.queued ? { ok: true, deferred: true } : pending;
  }
  // The license mail carries the purchase link; a buyer asking for the link again gets a separate one (also when parked).
  const link = separateLicenseLink(input.data, input.resend);
  if (link.leftToLicenseMail && await readBuyerEmailPolicy() === true) return { ok: true, skipped: true };
  if (input.data) input = { ...input, data: link.data };
  if (input.transactionalOnly) {
    try {
      const enabled = await readBuyerEmailPolicy();
      if (enabled === null) throw new Error('Buyer email policy unavailable');
      if (!enabled) return { ok: true, skipped: true };
    } catch {
      return input.retry ? queueAuthMailRetry({ email: input.email.trim().toLowerCase(), redirectTo: input.redirectTo,
        data: input.data, kind: input.retry, code: 'send_failed' }) : { ok: false, code: 'send_failed' };
    }
  }
  const normalizedEmail = input.email.trim().toLowerCase();

  // Address variants that reach the same inbox (+tag, Gmail dots) share one daily limit.
  const emailAllowed = input.paidTransferAccess
    || (input.orderMail ? await allowOrderMailToAddress(normalizedEmail)
      : await allowMailToAddress(normalizedEmail, input.visitorRequest ? await getRateLimitIdentifier() : undefined));
  // Past the per-address limit only a mail for a known purchase waits in the queue (the queue
  // delivers it once the limit allows); anything else is refused.
  const knownPurchase = input.retry === 'license' || (input.retry === 'post_checkout' && Boolean(input.data?.purchase_product));
  if (!emailAllowed) {
    if (!input.retry || !knownPurchase) return { ok: false, code: 'address_rate_limited', retryAfterSeconds: addressMailRetryAfterSeconds() };
    const parked = await queueAuthMailRetry({ email: normalizedEmail, redirectTo: input.redirectTo, data: input.data, kind: input.retry, code: ADDRESS_LIMIT_CODE, reopenSent: input.resend });
    // The queue can deliver it only when the inbox limit resets: the page must say when, not "within minutes".
    return !parked.ok && parked.queued ? { ...parked, retryAfterSeconds: addressMailRetryAfterSeconds() } : parked;
  }

  let redirectTo = input.redirectTo;
  let data = input.data;
  let grantRequestId: string | undefined;
  if (input.freeGrant) {
    const prepared = input.freeGrant.eventOrder
      ? await prepareEventRequest(normalizedEmail, input.freeGrant, input.freeGrant.eventOrder)
      : await prepareFreeGrantRequest(createAdminClient(), normalizedEmail, input.freeGrant.productSlug, input.freeGrant.customFieldValues);
    if (!prepared.ok) return { ok: false, code: prepared.code, ...(prepared.fieldErrors ? { fieldErrors: prepared.fieldErrors } : {}) };
    grantRequestId = prepared.requestId;
    const link = { ...input.freeGrant, eventOrder: undefined };
    redirectTo = buildFreeProductMagicLinkRedirect({ origin: getSellfBaseUrl(), ...link, grantRequestId });
    data = { ...data, purchase_product: await localizedProductName(createAdminClient(), input.freeGrant.productSlug, input.freeGrant.locale ?? 'en', prepared.productName) };
  }
  const result = await deliverMagicLink({
    email: normalizedEmail,
    redirectTo: withDeviceBinding(redirectTo, input.deviceBinding),
    shouldCreateUser: true,
    transactionalOnly: input.transactionalOnly,
    data,
  });
  // The link reached the buyer: the access link a paid order scheduled for them must not follow (W336).
  if (result.ok && input.retry === 'post_checkout') await markPostCheckoutMailSent(normalizedEmail, redirectTo);
  if (result.ok && grantRequestId) return { ...result, grantRequestId };
  if (result.ok || !input.retry || (result.code !== 'rate_limited' && result.code !== 'send_failed')) return result;
  return queueAuthMailRetry({ email: normalizedEmail, redirectTo, data, kind: input.retry, code: result.code, reopenSent: input.resend });
}

export async function requestMagicLink(input: MagicLinkRequestInput): Promise<MagicLinkResult> {
  if (isDemoMode()) return { ok: false, code: 'demo_mode' };
  if (input.redirectTo !== undefined && !getLoginReturnPath(input.redirectTo)) return { ok: false, code: 'invalid_request' };
  const ipAllowed = await checkRateLimit('magic_link_ip', 5, 15);
  const namedOrder = input.flow === 'post_checkout' && Boolean(input.paymentRef);
  // Its own higher limit, before captcha and the payment lookup: room for reloads of the payment page.
  if (namedOrder && !(await checkRateLimit('magic_link_order_ip', 30, 15))) return { ok: false, code: 'rate_limited' };
  // Past the IP limit only the link of a named paid order goes on, to the queue: it is the buyer's only mail.
  if (!ipAllowed && !namedOrder) return { ok: false, code: 'rate_limited' };

  const captchaResult = await verifyCaptchaToken(input.captchaToken);
  if (!captchaResult.success) return { ok: false, code: ipAllowed ? 'captcha_failed' : 'rate_limited' };

  // A post-payment link for a named order goes to the address stored with that paid order (E3-B10).
  const paymentRef = input.flow === 'post_checkout' ? input.paymentRef : undefined;
  const buyer = paymentRef && input.productSlug ? await resolvePaymentRefBuyer(paymentRef, input.productSlug) : null;
  if (!ipAllowed && !buyer) return { ok: false, code: 'rate_limited' };
  if (paymentRef && !buyer) return { ok: false, code: 'invalid_request' };
  const email = buyer?.email ?? input.email;
  if (!email) return { ok: false, code: 'invalid_request' };

  const emailValidation = await DisposableEmailService.validateEmail(email).catch(() => ({ isValid: false }));
  if (!emailValidation.isValid) return { ok: false, code: 'invalid_email' };

  const origin = getSellfBaseUrl();

  if (input.flow === 'login') {
    return sendTrustedMagicLink({
      visitorRequest: true,
      email,
      redirectTo: buildLoginMagicLinkRedirect(origin, input.redirectTo, input.locale),
      data: { locale: input.locale === 'pl' ? 'pl' : 'en' },
      deviceBinding: input.deviceBinding,
    });
  }

  if (!input.productSlug) return { ok: false, code: 'invalid_request' };

  if (input.flow === 'free_product') {
    return sendTrustedMagicLink({
      visitorRequest: true,
      freeGrant: { productSlug: input.productSlug, locale: input.locale, couponCode: input.couponCode, successUrl: input.successUrl, customFieldValues: input.customFieldValues, eventOrder: input.eventOrder },
      email,
      redirectTo: buildFreeProductMagicLinkRedirect({
        origin,
        productSlug: input.productSlug,
        locale: input.locale,
        couponCode: input.couponCode,
        successUrl: input.successUrl,
      }),
      data: { product_slug: input.productSlug, locale: input.locale === 'pl' ? 'pl' : 'en' },
      deviceBinding: input.deviceBinding,
    });

  }

  // flow === 'post_checkout' — the only mail a paying guest gets, so a refusal is retried by cron.
  // A link for a named order uses that order's language, not the language of whoever opened its page.
  const locale = buyer?.locale ?? input.locale;
  // Only a named order adds purchase details; a typed address gets the same plain link, answer and timing whether or
  // not it bought anything.
  const data = { ...(buyer ? await eventMailForSlug(email, input.productSlug, locale) : {}), locale: locale === 'pl' ? 'pl' : 'en' };
  const redirectTo = buildPostCheckoutMagicLinkRedirect({
    origin,
    productSlug: input.productSlug,
    locale,
    sessionId: undefined,
    paymentIntentId: undefined,
  });
  if (!ipAllowed) {
    return queueAuthMailRetry({ email: email.trim().toLowerCase(), redirectTo, data, kind: 'post_checkout', code: 'rate_limited', reopenSent: input.resend });
  }
  return sendTrustedMagicLink({
    visitorRequest: true,
    ...(buyer ? { retry: 'post_checkout' as const } : {}),
    ...(input.resend ? { resend: true } : {}),
    data,
    email,
    redirectTo,
    deviceBinding: buyer ? buyer.deviceBinding : input.deviceBinding,
  });
}

/** The registration is priced and checked before its link goes out (imported lazily: the module sends mail itself). */
async function prepareEventRequest(email: string, grant: NonNullable<SendTrustedMagicLinkInput['freeGrant']>, order: EventRegistration & { ip: string }) {
  const { saveEventRegistration } = await import('@/lib/services/free-event-order');
  const { ip, ...registration } = order;
  const saved = await saveEventRegistration(createAdminClient(), { email, slug: grant.productSlug, registration, ip,
    couponCode: grant.couponCode, customFieldValues: grant.customFieldValues });
  if (saved.ok) return { ok: true as const, requestId: saved.requestId, productName: saved.productName, fieldErrors: undefined };
  const code = saved.error === 'maintenance' ? 'maintenance' as const : saved.error === 'send_failed' ? 'send_failed' as const : 'invalid_request' as const;
  return { ok: false as const, code, fieldErrors: saved.fieldErrors };
}
