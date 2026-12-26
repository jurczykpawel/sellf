import { cookies } from 'next/headers';
import { OfferPrefillProvider } from '@/components/checkout-templates/OfferPrefill';
import { offerCookieName, readOfferPrefill } from '@/lib/payment/offer-prefill';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { createPublicClient } from '@/lib/supabase/server';
import { PRODUCT_PUBLIC_COLUMNS_CSV } from '@/lib/product-columns';
import { localizeProduct } from '@/lib/products/localized-read';
import { findWaitlistProduct } from '@/lib/products/waitlist-product';
import ProductPurchasePage from '@/components/ProductPurchasePage';
import type { Metadata } from 'next';
import type { Product } from '@/types';

interface PageProps {
  params: Promise<{ slug: string; locale: string }>;
}

// Enable ISR - cache for 60 seconds
export const revalidate = 60;

// OPTIMIZED: Cached data fetcher - React cache() deduplicates requests in the same render cycle
// This eliminates duplicate queries between generateMetadata() and CheckoutPage()
const getCheckoutProduct = cache(async (slug: string) => {
  const supabase = createPublicClient();
  // Don't filter by is_active - we might show waitlist for inactive products
  const { data: product } = await supabase
    .from('products')
    .select(PRODUCT_PUBLIC_COLUMNS_CSV)
    .eq('slug', slug)
    .single();

  return { product: (product as unknown as Product | null) ?? await findWaitlistProduct({ slug }) };
});

// Generate metadata for the checkout page
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug, locale } = await params;
  const { product } = await getCheckoutProduct(slug); // DEDUPED

  // Only show 404 if product doesn't exist at all, or is inactive WITHOUT waitlist
  if (!product || (!product.is_active && !product.enable_waitlist)) {
    return {
      title: 'Checkout - Product Not Found',
    };
  }

  const shown = await localizeProduct(product, locale);
  return {
    title: `Checkout - ${shown.name}`,
    description: `Purchase ${shown.name} - ${shown.description}`,
    robots: 'noindex, nofollow', // Prevent indexing of checkout pages
  };
}

export default async function CheckoutPage({ params }: PageProps) {
  const { slug, locale } = await params;
  const { product } = await getCheckoutProduct(slug); // DEDUPED - same request as generateMetadata()

  if (!product) {
    return notFound();
  }

  // Check if product is available for purchase
  const now = new Date();
  const availableFrom = product.available_from ? new Date(product.available_from) : null;
  const availableUntil = product.available_until ? new Date(product.available_until) : null;

  const isTemporallyAvailable =
    (!availableFrom || availableFrom <= now) &&
    (!availableUntil || availableUntil > now);

  const isFullyAvailable = product.is_active && isTemporallyAvailable;

  // If product is unavailable and doesn't have waitlist enabled, show 404
  if (!isFullyAvailable && !product.enable_waitlist) {
    return notFound();
  }

  const prefill = readOfferPrefill((await cookies()).get(offerCookieName(product.slug))?.value);

  return (
    <OfferPrefillProvider value={prefill}>
      <ProductPurchasePage product={product} locale={locale} />
    </OfferPrefillProvider>
  );
}
