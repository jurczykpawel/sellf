import { limitEmbedRequest } from '@/lib/embed/request-limit';
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';

import {
  buildEmbedCorsHeaders,
  buildEmbedReturnUrl,
  embedJson,
  loadAllowedOriginsForProduct,
  loadEmbedErrorOrigins,
  getEnvAllowedEmbedOrigins,
  parseEmbedCheckoutBody,
  getSellfBaseUrl,
  requireEmbedCaptcha,
} from '@/lib/embed/checkout-embed';
import { requiresStandardCheckout } from '@/lib/checkout-modules/profile';
import { belowSellerMinimum } from '@/lib/payment/custom-amount';
import { managedNeedsProductPage } from '@/lib/orders/payment-mode';
import { checkRateLimit, getRateLimitIdentifier } from '@/lib/rate-limiting';
import { takeOverHolds } from '@/lib/checkout/holds';
import { getStripeServer } from '@/lib/stripe/server';
import { COUPON_REJECTED_CODE, couponBudgetSpent, recordRejectedCouponAttempt } from '@/lib/coupons/rejection-limit';
import { getCaptchaConfig } from '@/lib/captcha/config';
import { CheckoutError, CheckoutErrorType } from '@/types/checkout';
import { CheckoutService } from '@/lib/services/checkout';
import { createAdminClient } from '@/lib/supabase/admin';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { attributionRequestContext, storeCheckoutAttribution } from '@/lib/attribution/store';
import { isBelowMinimumCharge, minimumChargeAmount, toMinorUnits } from '@/lib/currency/minor-units';

const PRODUCT_SELECT =
  'id, slug, name, price, currency, is_active, available_from, available_until, product_type, embed_enabled, seller_id, checkout_profile, event_mode, allow_custom_price, custom_price_min, checkout_template, is_bundle, issue_license_on_purchase, sales_mode, custom_checkout_fields, delivery_consent_required' as const;

type EmbedProduct = {
  id: string;
  slug: string;
  name: string;
  price: number;
  currency: string;
  is_active: boolean;
  available_from: string | null;
  available_until: string | null;
  product_type: string;
  embed_enabled: boolean;
  seller_id: string | null;
  checkout_profile?: unknown;
  delivery_consent_required?: boolean;
  event_mode?: boolean;
  checkout_template?: string;
  is_bundle?: boolean;
  issue_license_on_purchase?: boolean;
  sales_mode?: string;
  custom_checkout_fields?: unknown;
  allow_custom_price?: boolean;
  custom_price_min?: number | null;
};

export async function OPTIONS(request: NextRequest) {
  const limited = await limitEmbedRequest('embed_request');
  if (limited) return limited;
  const adminClient = createAdminClient();
  const productSlug = request.nextUrl.searchParams.get('productSlug');
  const { allowedOrigins } = productSlug
    ? await loadEmbedContext(adminClient, productSlug)
    : { allowedOrigins: [] };
  const origin = request.headers.get('origin');

  if (!buildEmbedCorsHeaders(origin, allowedOrigins)['Access-Control-Allow-Origin']) {
    return new NextResponse(null, { status: 403 });
  }

  return new NextResponse(null, {
    status: 204,
    headers: buildEmbedCorsHeaders(origin, allowedOrigins),
  });
}

export async function POST(request: Request) {
  const limited = await limitEmbedRequest('embed_request');
  if (limited) return limited;
  const origin = request.headers.get('origin');
  const adminClient = createAdminClient();

  let body: unknown;
  try {
    body = await readJsonBody(request);
  } catch (err) {
    if (err instanceof ApiPayloadTooLargeError) {
      return embedJson({ error: 'Request body too large' }, 413, origin, await loadEmbedErrorOrigins(adminClient, request));
    }
    return embedJson({ error: 'Invalid request' }, 400, origin, await loadEmbedErrorOrigins(adminClient, request, body));
  }

  const parsed = parseEmbedCheckoutBody(body);
  if (!parsed.ok) {
    return embedJson({ error: parsed.error }, 400, origin, await loadEmbedErrorOrigins(adminClient, request, body));
  }

  const { product, allowedOrigins } = await loadEmbedContext(adminClient, parsed.value.productSlug);

  if (!buildEmbedCorsHeaders(origin, allowedOrigins)['Access-Control-Allow-Origin']) {
    return embedJson({ error: 'Forbidden' }, 403, origin, allowedOrigins);
  }

  // 30 sessions per 5-minute sliding window per fingerprint. Bigger window
  // previously (20/300m = 5h) was too tight: a buyer who fat-fingers BLIK
  // a couple times legitimately hits 4-5 attempts, and the same fingerprint
  // covers everyone behind a NAT.
  const rateLimitOk = await checkRateLimit('embed_checkout_session', 30, 5);
  if (!rateLimitOk) {
    // One log row per network in five minutes, however many attempts are refused.
    if (await checkRateLimit('embed_checkout_limited_log', 1, 5)) {
      await logEmbedCheckoutEvent(adminClient, {
        productId: null,
        productSlug: parsed.value.productSlug,
        origin,
        email: parsed.value.email,
        action: 'paid_checkout',
        status: 'rate_limited',
      });
    }
    return embedJson({ error: 'Too many requests' }, 429, origin, allowedOrigins);
  }

  if (!product || !isEmbeddableProduct(product)) {
    await logEmbedCheckoutEvent(adminClient, {
      productId: product?.id ?? null,
      productSlug: parsed.value.productSlug,
      origin,
      email: parsed.value.email,
      action: 'paid_checkout',
      status: 'denied',
    });
    return embedJson({ error: 'Product is not available' }, 404, origin, allowedOrigins);
  }

  const standardCheckoutRequired = async (error = 'This product requires the standard checkout. Open the product page to continue.') => {
    await logEmbedCheckoutEvent(adminClient, { productId: product.id, productSlug: product.slug, origin, email: parsed.value.email, action: 'paid_checkout', status: 'standard_checkout_required' });
    return embedJson({ productUrl: `${getSellfBaseUrl()}/${parsed.value.locale === 'pl' ? 'pl' : 'en'}/p/${encodeURIComponent(product.slug)}`, error, code: 'STANDARD_CHECKOUT_REQUIRED' }, 422, origin, allowedOrigins);
  };
  // The embed sells neither a seat at an event nor a price under the seller's minimum.
  if (requiresStandardCheckout(product.checkout_profile, product) || product.event_mode
    || belowSellerMinimum(product.price, product) || managedNeedsProductPage(product)) return standardCheckoutRequired();

  // W146 B6: legacy products priced under Stripe's minimum exist in seller databases;
  // answer with a code the loader translates instead of a Stripe 500.
  if (isBelowMinimumCharge(toMinorUnits(product.price, product.currency), product.currency)) {
    await logEmbedCheckoutEvent(adminClient, {
      productId: product.id,
      productSlug: product.slug,
      origin,
      email: parsed.value.email,
      action: 'paid_checkout',
      status: 'failed',
    });
    return embedJson({ error: 'Product price is below the minimum charge', code: 'AMOUNT_BELOW_MINIMUM' }, 422, origin, allowedOrigins);
  }

  if (product.price !== 0) {
    const captchaConfig = getCaptchaConfig();
    const captchaRequired = captchaConfig.provider !== 'none';

    // Two-step: SDK first posts without a token to learn the captcha config,
    // then re-posts with the verified token. Returning a structured response
    // keeps the front-end free of /api/runtime-config calls (which lack CORS
    // headers for the embed origin).
    if (captchaRequired && !parsed.value.turnstileToken) {
      return embedJson(
        {
          kind: 'paid_needs_captcha' as const,
          captcha: captchaConfig,
          product: {
            slug: product.slug,
            name: product.name,
            price: product.price,
            currency: product.currency,
          },
        },
        200,
        origin,
        allowedOrigins,
      );
    }

    const captchaFail = await requireEmbedCaptcha(
      parsed.value.turnstileToken,
      origin,
      allowedOrigins,
    );
    if (captchaFail) {
      await logEmbedCheckoutEvent(adminClient, {
        productId: product.id,
        productSlug: product.slug,
        origin,
        email: parsed.value.email,
        action: 'paid_checkout',
        status: 'denied',
      });
      return captchaFail;
    }
  }

  if (product.price === 0) {
    return embedJson(
      {
        kind: 'free' as const,
        product: {
          slug: product.slug,
          name: product.name,
          price: product.price,
          currency: product.currency,
        },
        captcha: getCaptchaConfig(),
      },
      200,
      origin,
      allowedOrigins,
    );
  }

  if (parsed.value.couponCode && await couponBudgetSpent(parsed.value.couponCode, { checkout: true })) {
    await logEmbedCheckoutEvent(adminClient, { productId: product.id, productSlug: product.slug, origin, email: parsed.value.email, action: 'paid_checkout', status: 'rate_limited' });
    return embedJson({ error: 'Too many requests' }, 429, origin, allowedOrigins);
  }

  try {
    if (parsed.value.email) {
      const stripe = await getStripeServer();
      if (stripe) await takeOverHolds(stripe, adminClient, { productId: product.id, email: parsed.value.email, source: await getRateLimitIdentifier() });
    }
    const checkout = new CheckoutService();
    const embedSessionId = randomUUID();
    const session = await checkout.createCheckoutSession(
      {
        productId: product.id,
        ...(parsed.value.email ? { email: parsed.value.email } : {}),
        ...(parsed.value.couponCode ? { couponCode: parsed.value.couponCode } : {}),
      },
      buildEmbedReturnUrl(product.slug, parsed.value.locale),
      undefined,
      { embedSessionId, attributionRef: embedSessionId, locale: parsed.value.locale },
    );
    await storeCheckoutAttribution(adminClient, [embedSessionId, session.sessionId], parsed.value.attribution,
      await attributionRequestContext(request.headers, 'seller'));

    await logEmbedCheckoutEvent(adminClient, {
      productId: product.id,
      productSlug: product.slug,
      origin,
      email: parsed.value.email,
      action: 'paid_checkout',
      status: 'session_created',
      embedSessionId,
      stripeSessionId: session.sessionId,
    });

    return embedJson(
      {
        kind: 'paid' as const,
        clientSecret: session.clientSecret,
        sessionId: session.sessionId,
        // The coupon discount stopped at Stripe's minimum payment; the loader says so at the coupon.
        ...(session.minimumApplied ? { minimumApplied: true, minimumAmount: minimumChargeAmount(product.currency) } : {}),
        product: {
          slug: product.slug,
          name: product.name,
          price: product.price,
          currency: product.currency,
        },
      },
      200,
      origin,
      allowedOrigins,
    );
  } catch (error) {
    if (error instanceof CheckoutError) {
      if (error.code === 'STANDARD_CHECKOUT_REQUIRED') return standardCheckoutRequired(error.message);
      // Same rule as the shop checkout: only a rejected code spends the budget.
      // Reached after the captcha, so it cannot be probed anonymously.
      if (error.code === COUPON_REJECTED_CODE && parsed.value.couponCode
        && !(await recordRejectedCouponAttempt(parsed.value.couponCode, { checkout: true }))) {
        await logEmbedCheckoutEvent(adminClient, {
          productId: product.id,
          productSlug: product.slug,
          origin,
          email: parsed.value.email,
          action: 'paid_checkout',
          status: 'rate_limited',
        });
        return embedJson({ error: 'Too many requests' }, 429, origin, allowedOrigins);
      }
      await logEmbedCheckoutEvent(adminClient, {
        productId: product.id,
        productSlug: product.slug,
        origin,
        email: parsed.value.email,
        action: 'paid_checkout',
        status: 'failed',
      });
      return embedJson(
        {
          error: error.message,
          type: error.type,
          ...(error.code ? { code: error.code } : {}),
        },
        error.statusCode,
        origin,
        allowedOrigins,
      );
    }

    await logEmbedCheckoutEvent(adminClient, {
      productId: product.id,
      productSlug: product.slug,
      origin,
      email: parsed.value.email,
      action: 'paid_checkout',
      status: 'failed',
    });
    return embedJson(
      {
        error: 'Failed to create checkout session',
        type: CheckoutErrorType.UNKNOWN_ERROR,
      },
      500,
      origin,
      allowedOrigins,
    );
  }
}

async function loadEmbedContext(
  adminClient: ReturnType<typeof createAdminClient>,
  productSlug: string,
): Promise<{ product: EmbedProduct | null; allowedOrigins: string[] }> {
  const { data, error } = await adminClient
    .from('products')
    .select(PRODUCT_SELECT)
    .eq('slug', productSlug)
    .maybeSingle();

  if (error || !data) return { product: null, allowedOrigins: getEnvAllowedEmbedOrigins() };

  const product = data as EmbedProduct;
  const allowedOrigins = await loadAllowedOriginsForProduct(adminClient, product.seller_id);
  return { product, allowedOrigins };
}

function isEmbeddableProduct(product: EmbedProduct): boolean {
  const now = new Date();
  const availableFrom = product.available_from ? new Date(product.available_from) : null;
  const availableUntil = product.available_until ? new Date(product.available_until) : null;

  return (
    product.embed_enabled === true &&
    product.is_active === true &&
    product.product_type === 'one_time' &&
    (!availableFrom || availableFrom <= now) &&
    (!availableUntil || availableUntil > now)
  );
}

async function logEmbedCheckoutEvent(
  adminClient: ReturnType<typeof createAdminClient>,
  input: {
    productId: string | null;
    productSlug: string;
    origin: string | null;
    email?: string;
    action: 'paid_checkout';
    status: 'session_created' | 'denied' | 'failed' | 'rate_limited' | 'standard_checkout_required';
    stripeSessionId?: string;
    embedSessionId?: string;
  },
): Promise<void> {
  try {
    await adminClient.from('embed_checkout_log').insert({
      action: input.action,
      status: input.status,
      product_id: input.productId,
      product_slug: input.productSlug,
      origin: input.origin,
      email: input.email ?? null,
      embed_session_id: input.embedSessionId ?? null,
      stripe_session_id: input.stripeSessionId ?? null,
    });
  } catch {
    // Logging must not block checkout creation.
  }
}
