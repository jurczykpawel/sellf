import { NextResponse } from 'next/server';

import { normalizeCouponCode } from '@/lib/coupons/normalize-code';
import { getPublicBaseUrl } from '@/lib/utils/canonical-url';
import { verifyCaptchaToken } from '@/lib/captcha/verify';
import type { createAdminClient } from '@/lib/supabase/admin';

const LOCALHOST_ORIGIN_PATTERN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/;
const PRODUCT_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,120}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COUPON_CODE_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

const PAID_CHECKOUT_KEYS = new Set(['productSlug', 'email', 'couponCode', 'turnstileToken', 'locale', 'attribution']);
const FREE_ACCESS_KEYS = new Set(['productSlug', 'email', 'website', 'turnstileToken', 'attribution', 'locale']);

export interface EmbedCheckoutBody {
  locale?: 'pl' | 'en' | 'fr' | 'auto';
  productSlug: string;
  email?: string;
  couponCode?: string;
  turnstileToken?: string;
  /** Purchase source collected by the loader; untrusted, normalized by lib/attribution/normalize.ts. */
  attribution?: unknown;
}

export interface EmbedFreeAccessBody {
  locale?: 'pl' | 'en' | 'fr';
  productSlug: string;
  email: string;
  honeypot: string;
  turnstileToken?: string;
  attribution?: unknown;
}

type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export function sanitizeAllowedEmbedOrigins(origins: unknown): string[] {
  if (!Array.isArray(origins)) return [];

  const normalized = origins
    .filter((origin): origin is string => typeof origin === 'string')
    .map((origin) => normalizeOrigin(origin))
    .filter((origin): origin is string => origin !== null);

  return [...new Set(normalized)];
}

export function getEnvAllowedEmbedOrigins(): string[] {
  const raw = process.env.SELLF_EMBED_ALLOWED_ORIGINS;
  if (!raw) return [];

  return sanitizeAllowedEmbedOrigins(
    raw
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
}

/**
 * Resolve the embed allowlist for a product by slug. Used by routes that only
 * have the slug (e.g. the captcha challenge endpoint) and need the seller's
 * allowed origins to attach CORS headers. Returns the env fallback on miss.
 */
export async function loadAllowedOriginsForProductSlug(
  adminClient: ReturnType<typeof createAdminClient>,
  productSlug: string,
): Promise<string[]> {
  const { data, error } = await adminClient
    .from('products')
    .select('seller_id')
    .eq('slug', productSlug)
    .maybeSingle();

  if (error || !data) return getEnvAllowedEmbedOrigins();
  return loadAllowedOriginsForProduct(adminClient, (data as { seller_id: string | null }).seller_id);
}

/** Resolve early response origins from a valid product slug, before body validation. */
export async function loadEmbedErrorOrigins(
  adminClient: ReturnType<typeof createAdminClient>,
  request: Request,
  body?: unknown,
): Promise<string[]> {
  const slug = parseProductSlug(isRecord(body) ? body.productSlug : undefined)
    ?? parseProductSlug(new URL(request.url).searchParams.get('productSlug'));
  return slug ? loadAllowedOriginsForProductSlug(adminClient, slug) : getEnvAllowedEmbedOrigins();
}

export async function loadAllowedOriginsForProduct(
  adminClient: ReturnType<typeof createAdminClient>,
  sellerId: string | null,
): Promise<string[]> {
  if (sellerId) {
    const { data } = await adminClient
      .from('seller_embed_settings')
      .select('allowed_embed_origins')
      .eq('seller_id', sellerId)
      .maybeSingle();

    const dbOrigins = sanitizeAllowedEmbedOrigins(data?.allowed_embed_origins ?? []);
    if (dbOrigins.length > 0) return dbOrigins;
  } else {
    // Products without a seller belong to the shop: only an admin's row may
    // stand in, and only when exactly one exists.
    const { data: admins } = await adminClient.from('admin_users').select('user_id');
    const adminIds = (admins ?? []).map((row: { user_id: string }) => row.user_id);
    const { data } = adminIds.length > 0
      ? await adminClient
        .from('seller_embed_settings')
        .select('allowed_embed_origins')
        .in('seller_id', adminIds)
        .limit(2)
      : { data: null };

    if (data && data.length === 1) {
      const dbOrigins = sanitizeAllowedEmbedOrigins(data[0]?.allowed_embed_origins ?? []);
      if (dbOrigins.length > 0) return dbOrigins;
    }
  }

  return getEnvAllowedEmbedOrigins();
}

export function normalizeOrigin(origin: string): string | null {
  try {
    const url = new URL(origin.trim());
    if (url.pathname !== '/' || url.search || url.hash || !url.hostname) return null;
    if (url.protocol === 'https:' || LOCALHOST_ORIGIN_PATTERN.test(url.origin)) {
      return url.origin;
    }
  } catch {
    return null;
  }
  return null;
}

export function isAllowedEmbedOrigin(origin: string | null, allowedOrigins: string[]): boolean {
  if (!origin) return false;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  return allowedOrigins.includes(normalized);
}

export function buildEmbedCorsHeaders(
  origin: string | null,
  allowedOrigins: string[],
  methods = 'POST, OPTIONS',
): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, X-Sellf-Embed-Version',
    'Access-Control-Max-Age': '600',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };

  if (origin && isAllowedEmbedOrigin(origin, allowedOrigins)) {
    const normalized = normalizeOrigin(origin);
    if (normalized) headers['Access-Control-Allow-Origin'] = normalized;
  }

  return headers;
}

export function embedJson(
  data: unknown,
  status: number,
  origin: string | null,
  allowedOrigins: string[],
): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: buildEmbedCorsHeaders(origin, allowedOrigins),
  });
}

/**
 * Verify a captcha token for an embed route. Returns null on success or an
 * embedJson 400 with the CORS headers attached on failure. Routes wrap this
 * around their inline-logging concerns where needed.
 */
export async function requireEmbedCaptcha(
  token: string | null | undefined,
  origin: string | null,
  allowedOrigins: string[],
): Promise<NextResponse | null> {
  const result = await verifyCaptchaToken(token);
  if (result.success) return null;
  return embedJson(
    { error: result.error || 'Security verification failed. Please try again.' },
    400,
    origin,
    allowedOrigins,
  );
}

export function parseEmbedCheckoutBody(body: unknown): ParseResult<EmbedCheckoutBody> {
  if (!isRecord(body)) return { ok: false, error: 'Invalid request' };
  if (!hasOnlyKeys(body, PAID_CHECKOUT_KEYS)) return { ok: false, error: 'Invalid request' };

  const productSlug = parseProductSlug(body.productSlug);
  if (!productSlug) return { ok: false, error: 'Invalid request' };

  const email = parseOptionalEmail(body.email);
  if (email === false) return { ok: false, error: 'Invalid request' };

  const couponCode = parseOptionalCouponCode(body.couponCode);
  if (couponCode === false) return { ok: false, error: 'Invalid request' };

  const turnstileToken =
    typeof body.turnstileToken === 'string' ? body.turnstileToken.trim() : undefined;

  return {
    ok: true,
    value: {
      productSlug,
      locale: body.locale === 'pl' || body.locale === 'en' || body.locale === 'fr' ? body.locale : 'auto',
      ...(email ? { email } : {}),
      ...(couponCode ? { couponCode } : {}),
      ...(turnstileToken ? { turnstileToken } : {}),
      ...(isRecord(body.attribution) ? { attribution: body.attribution } : {}),
    },
  };
}

export function parseEmbedFreeAccessBody(body: unknown): ParseResult<EmbedFreeAccessBody> {
  if (!isRecord(body)) return { ok: false, error: 'Invalid request' };
  if (!hasOnlyKeys(body, FREE_ACCESS_KEYS)) return { ok: false, error: 'Invalid request' };

  const productSlug = parseProductSlug(body.productSlug);
  if (!productSlug) return { ok: false, error: 'Invalid request' };

  const email = parseRequiredEmail(body.email);
  if (!email) return { ok: false, error: 'Invalid request' };

  const honeypot = typeof body.website === 'string' ? body.website.trim() : '';
  const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken.trim() : undefined;

  return {
    ok: true,
    value: {
      productSlug,
      email,
      honeypot,
      ...(body.locale === 'pl' || body.locale === 'en' || body.locale === 'fr' ? { locale: body.locale } : {}),
      ...(turnstileToken ? { turnstileToken } : {}),
      ...(isRecord(body.attribution) ? { attribution: body.attribution } : {}),
    },
  };
}

export function getSellfBaseUrl(): string {
  return getPublicBaseUrl();
}

export function buildEmbedReturnUrl(productSlug: string, locale?: string): string {
  const prefix = locale === 'pl' || locale === 'en' || locale === 'fr' ? `/${locale}` : '';
  return `${getSellfBaseUrl()}${prefix}/p/${encodeURIComponent(productSlug)}/payment-status?session_id={CHECKOUT_SESSION_ID}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowedKeys: Set<string>): boolean {
  return Object.keys(value).every((key) => allowedKeys.has(key));
}

function parseProductSlug(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const slug = value.trim();
  if (!PRODUCT_SLUG_PATTERN.test(slug)) return null;
  return slug;
}

function parseOptionalEmail(value: unknown): string | false | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return parseRequiredEmail(value) || false;
}

function parseOptionalCouponCode(value: unknown): string | false | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') return false;
  const code = normalizeCouponCode(value);
  if (code === '') return undefined;
  return COUPON_CODE_PATTERN.test(code) ? code : false;
}

function parseRequiredEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email) || email.length > 254) return null;
  return email;
}
