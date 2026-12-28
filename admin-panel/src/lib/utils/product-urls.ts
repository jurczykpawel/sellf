/**
 * Product URL Builder
 *
 * Centralizes product URL generation.
 * Product pages: /p/{slug}
 * Checkout:      /checkout/{slug}
 * Payment status: /p/{slug}/payment-status
 *
 * Usage:
 *   import { productUrl, checkoutUrl } from '@/lib/utils/product-urls';
 *   productUrl('my-product')     // → /p/my-product
 *   checkoutUrl('my-product')    // → /checkout/my-product
 */

const SAFE_SLUG = /^[a-zA-Z0-9_-]+$/;

/** Whether a value taken from a request has the shape of a product address. */
export function isSafeSlug(value: unknown): value is string {
  return typeof value === 'string' && SAFE_SLUG.test(value);
}

function assertSafeSlug(value: string, name: string): void {
  if (!isSafeSlug(value)) {
    throw new Error(`Invalid ${name}: "${value}"`);
  }
}

/** Product page URL */
export function productUrl(slug: string, locale?: string): string {
  assertSafeSlug(slug, 'slug');
  const prefix = locale === 'pl' || locale === 'en' ? `/${locale}` : '';
  return `${prefix}/p/${slug}`;
}

/** Checkout page URL */
export function checkoutUrl(slug: string, locale?: string): string {
  assertSafeSlug(slug, 'slug');
  const prefix = locale === 'pl' || locale === 'en' ? `/${locale}` : '';
  return `${prefix}/checkout/${slug}`;
}

/** Payment status page URL */
export function paymentStatusUrl(slug: string): string {
  assertSafeSlug(slug, 'slug');
  return `/p/${slug}/payment-status`;
}
