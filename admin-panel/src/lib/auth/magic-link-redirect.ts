/**
 * Magic-link `emailRedirectTo` URL builders.
 *
 * Both flows route post-login traffic through `/auth/product-access`, which
 * resolves access state and redirects to the product page.
 */

import { z } from 'zod';

const loginwallIdSchema = z.string().uuid();

interface PostCheckoutInput {
  origin: string;
  productSlug: string;
  locale?: string;
  sessionId: string | undefined;
  paymentIntentId: string | undefined;
}

interface FreeProductInput {
  origin: string;
  productSlug: string;
  locale?: string;
  couponCode?: string | null;
  successUrl?: string | null;
  grantRequestId?: string;
}

function buildAuthCallbackUrl(origin: string, redirectPath: string): string {
  const path = getLoginReturnPath(redirectPath);
  return path
    ? `${origin}/auth/callback?redirect_to=${encodeURIComponent(path)}`
    : `${origin}/auth/callback?flow=login`;
}

function buildProductAccessPath(productSlug: string, params?: Record<string, string | null | undefined>, locale?: string): string {
  // encodeURIComponent (not URLSearchParams) so spaces become %20, not '+',
  // matching how the rest of the codebase builds redirect targets.
  const parts = [`product=${encodeURIComponent(productSlug)}`];
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v) parts.push(`${k}=${encodeURIComponent(v)}`);
    }
  }
  const prefix = locale === 'pl' || locale === 'en' ? `/${locale}` : '';
  return `${prefix}/auth/product-access?${parts.join('&')}`;
}

/**
 * Magic-link callback URL for the post-checkout flow.
 *
 * `sessionId` / `paymentIntentId` are accepted by the call sites for symmetry
 * with the upstream API but are not embedded in the returned URL. After
 * login the user lands on /auth/product-access which resolves access state
 * and routes onward.
 */
export function buildPostCheckoutMagicLinkRedirect(input: PostCheckoutInput): string {
  void input.sessionId;
  void input.paymentIntentId;
  const redirectPath = buildProductAccessPath(input.productSlug, undefined, input.locale);
  return buildAuthCallbackUrl(input.origin, redirectPath);
}

/**
 * Magic-link callback URL for a plain login (no product context). Deliberately
 * omits `redirect_to` so `/auth/callback` falls through to its own role-based
 * default (admins → /dashboard, everyone else → /my-products). `flow=login`
 * keeps a `?` in the URL — required because email templates append
 * `&token_hash=...` after it; the callback ignores unrecognized params.
 */
export function buildLoginMagicLinkRedirect(origin: string, redirectTo?: string, locale?: string): string {
  // The locale marker keeps a failed link's login page in the sender's language even when the
  // return path carries no locale prefix (LoginWall).
  const localeParam = locale === 'pl' || locale === 'en' ? `&locale=${locale}` : '';
  const path = getLoginReturnPath(redirectTo);
  if (path) return `${buildAuthCallbackUrl(origin, path)}${localeParam}`;
  return `${origin}/auth/callback?flow=login${localeParam}`;
}

/**
 * Magic-link callback URL for the free-product flow (`useFreeAccess`,
 * `FreeProductForm`, embed free-access API). Coupon and success_url are passed
 * through; the product slug + coupon are non-secret values already available
 * to the client building this URL.
 */
export function buildFreeProductMagicLinkRedirect(input: FreeProductInput): string {
  const redirectPath = buildProductAccessPath(input.productSlug, {
    coupon: input.couponCode ?? undefined,
    success_url: input.successUrl ?? undefined,
    free_grant: input.grantRequestId,
  }, input.locale);
  return buildAuthCallbackUrl(input.origin, redirectPath);
}

/** Supported account, product and loginwall destinations, in their canonical wire form. */
export function getLoginReturnPath(value: string | null | undefined): string | undefined {
  if (!value || value.length > 4096 || /[\u0000-\u0020\u007f\\#]/.test(value)) return undefined;
  const [path, query, ...rest] = value.split('?');
  if (rest.length) return undefined;
  if (/^\/(en|pl)\/checkout\/[a-zA-Z0-9_-]{1,100}\/renew$/.test(path) && query === undefined) return path;
  if (/^\/(?:en\/|pl\/)?affiliates\/apply$/.test(path)) return query === undefined ? value : undefined;
  if (/^\/(?:en\/|pl\/)?auth\/lead$/.test(path)) return /^token=[a-f0-9]{64}$/.test(query ?? '') ? value : undefined;
  const isLoginwall = /^\/(?:en\/|pl\/)?loginwall\/protect$/.test(path);
  if ((!isLoginwall && !/^\/(?:en\/|pl\/)?auth\/product-access$/.test(path)) || !query) return undefined;

  const params = new URLSearchParams(query);
  if (isLoginwall) {
    if (!loginwallIdSchema.safeParse(params.get('id')).success || !params.has('redirect')) return undefined;
    // The protect route validates the redirect domain against allowed_embed_origins.
  } else {
    const requestId = params.get('free_grant');
    if (requestId && !loginwallIdSchema.safeParse(requestId).success) return undefined;
    const product = params.get('product');
    if (!product || !/^[a-zA-Z0-9_ -]{1,100}$/.test(product)) return undefined;
  }
  const limits: Record<string, number> = isLoginwall
    ? { id: 36, redirect: 2048 }
    : { product: 100, coupon: 64, success_url: 2048, free_grant: 36 };
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const [key, item] of params) {
    if (!Object.hasOwn(limits, key) || seen.has(key) || !item || item.length > limits[key] || /[\u0000-\u001f\u007f]/.test(item)) return undefined;
    seen.add(key);
    parts.push(`${key}=${encodeURIComponent(item)}`);
  }
  return parts.join('&') === query ? value : undefined;
}
