import { limitEmbedRequest } from '@/lib/embed/request-limit';
import { NextRequest, NextResponse } from 'next/server';

import {
  buildEmbedCorsHeaders,
  getSellfBaseUrl,
  embedJson,
  loadAllowedOriginsForProduct,
  loadEmbedErrorOrigins,
  getEnvAllowedEmbedOrigins,
  parseEmbedFreeAccessBody,
} from '@/lib/embed/checkout-embed';
import { DEMO_MODE_ERROR } from '@/lib/demo-guard';
import { requestMagicLink } from '@/lib/auth/magic-link/request';
import { maintenanceErrorBody } from '@/lib/maintenance/guard';
import { isFreeProduct, requiresStandardCheckout } from '@/lib/checkout-modules/profile';
import { checkRateLimit } from '@/lib/rate-limiting';
import { createAdminClient } from '@/lib/supabase/admin';
import { attributionRequestContext, storeFreeCheckoutAttribution } from '@/lib/attribution/store';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';

const PRODUCT_SELECT =
  'id, slug, name, price, is_active, available_from, available_until, embed_enabled, seller_id, checkout_profile, event_mode, allow_custom_price, custom_price_min, checkout_template, is_bundle, issue_license_on_purchase, product_type' as const;

type FreeEmbedProduct = {
  id: string;
  slug: string;
  name: string;
  price: number;
  is_active: boolean;
  available_from: string | null;
  available_until: string | null;
  embed_enabled: boolean;
  seller_id: string | null;
  checkout_profile?: unknown;
  event_mode?: boolean;
  checkout_template?: string;
  is_bundle?: boolean;
  issue_license_on_purchase?: boolean;
  allow_custom_price?: boolean;
  custom_price_min?: number | null;
  product_type?: string;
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

  const parsed = parseEmbedFreeAccessBody(body);
  if (!parsed.ok) {
    return embedJson({ error: parsed.error }, 400, origin, await loadEmbedErrorOrigins(adminClient, request, body));
  }

  const { product, allowedOrigins } = await loadEmbedContext(adminClient, parsed.value.productSlug);

  if (!buildEmbedCorsHeaders(origin, allowedOrigins)['Access-Control-Allow-Origin']) {
    return embedJson({ error: 'Forbidden' }, 403, origin, allowedOrigins);
  }

  if (parsed.value.honeypot) {
    // Bot hits are logged up to the network's limit, so a script cannot grow the log without end.
    // The response is identical on both paths to avoid leaking rate-limit state to bots.
    if (await checkRateLimit('embed_free_access_honeypot', 20, 300)) {
      await logEmbedFreeAccessEvent(adminClient, {
        productId: product?.id ?? null,
        productSlug: parsed.value.productSlug,
        origin,
        email: parsed.value.email,
        status: 'bot_filtered',
      });
    }

    return embedJson(
      {
        success: true,
        message: 'Check your email for the access link.',
      },
      200,
      origin,
      allowedOrigins,
    );
  }

  const rateLimitOk = await checkRateLimit('embed_free_access', 5, 300);
  if (!rateLimitOk) {
    return embedJson({ error: 'Too many requests' }, 429, origin, allowedOrigins);
  }

  if (!product || !isFreeEmbeddableProduct(product)) {
    return embedJson({ error: 'Product is not available' }, 404, origin, allowedOrigins);
  }

  // A paid minimum and an event go to the product page, where the buyer chooses and pays.
  if (!isFreeProduct(product) || requiresStandardCheckout(product.checkout_profile, product)) {
    await logEmbedFreeAccessEvent(adminClient, { productId: product.id, productSlug: product.slug, origin, email: parsed.value.email, status: 'standard_checkout_required' });
    return embedJson({ error: 'This product requires the standard checkout.', code: 'STANDARD_CHECKOUT_REQUIRED',
      productUrl: `${getSellfBaseUrl()}/${parsed.value.locale === 'pl' ? 'pl' : 'en'}/p/${encodeURIComponent(product.slug)}` }, 422, origin, allowedOrigins);
  }

  const result = await requestMagicLink({
    flow: 'free_product',
    productSlug: product.slug,
    email: parsed.value.email,
    captchaToken: parsed.value.turnstileToken,
    ...(parsed.value.locale ? { locale: parsed.value.locale } : {}),
  });

  await logEmbedFreeAccessEvent(adminClient, {
    productId: product.id,
    productSlug: product.slug,
    origin,
    email: parsed.value.email,
    status: result.ok ? 'magic_link_sent' : 'failed',
  });
  if (result.ok && parsed.value.attribution) {
    await storeFreeCheckoutAttribution(adminClient, product.slug, result.grantRequestId,
      parsed.value.attribution, await attributionRequestContext(request.headers, 'seller'));
  }

  if (!result.ok) {
    if (result.code === 'demo_mode') {
      return embedJson({ error: DEMO_MODE_ERROR, code: 'demo_mode' }, 403, origin, allowedOrigins);
    }
    if (result.code === 'captcha_failed') {
      return embedJson(
        { error: 'Security verification failed. Please try again.' },
        400,
        origin,
        allowedOrigins,
      );
    }
    if (result.code === 'invalid_email') {
      return embedJson({ error: 'Invalid request' }, 400, origin, allowedOrigins);
    }
    if ((result.code === 'rate_limited' || result.code === 'address_rate_limited')) {
      return embedJson({ error: 'Too many requests' }, 429, origin, allowedOrigins);
    }
    if (result.code === 'maintenance') {
      return embedJson(maintenanceErrorBody(), 503, origin, allowedOrigins);
    }
    return embedJson({ error: 'Failed to send access link' }, 500, origin, allowedOrigins);
  }

  return embedJson(
    {
      success: true,
      message: 'Check your email for the access link.',
      productName: product.name,
    },
    200,
    origin,
    allowedOrigins,
  );
}

async function loadEmbedContext(
  adminClient: ReturnType<typeof createAdminClient>,
  productSlug: string,
): Promise<{ product: FreeEmbedProduct | null; allowedOrigins: string[] }> {
  const { data, error } = await adminClient
    .from('products')
    .select(PRODUCT_SELECT)
    .eq('slug', productSlug)
    .maybeSingle();

  if (error || !data) return { product: null, allowedOrigins: getEnvAllowedEmbedOrigins() };

  const product = data as FreeEmbedProduct;
  const allowedOrigins = await loadAllowedOriginsForProduct(adminClient, product.seller_id);
  return { product, allowedOrigins };
}

function isFreeEmbeddableProduct(product: FreeEmbedProduct): boolean {
  const now = new Date();
  const availableFrom = product.available_from ? new Date(product.available_from) : null;
  const availableUntil = product.available_until ? new Date(product.available_until) : null;

  return (
    product.embed_enabled === true &&
    product.is_active === true &&
    product.price === 0 &&
    (!availableFrom || availableFrom <= now) &&
    (!availableUntil || availableUntil > now)
  );
}

async function logEmbedFreeAccessEvent(
  adminClient: ReturnType<typeof createAdminClient>,
  input: {
    productId: string | null;
    productSlug: string;
    origin: string | null;
    email: string;
    status: 'magic_link_sent' | 'failed' | 'bot_filtered' | 'standard_checkout_required';
  },
): Promise<void> {
  try {
    await adminClient.from('embed_checkout_log').insert({
      action: 'free_email_gate',
      status: input.status,
      product_id: input.productId,
      product_slug: input.productSlug,
      origin: input.origin,
      email: input.email,
    });
  } catch {
    // Logging must not block free access delivery.
  }
}
