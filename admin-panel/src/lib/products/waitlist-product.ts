/**
 * An active product with a waitlist outside its sale window is hidden from visitors by the database
 * (storefront, search, sitemap, public API). Its own product page, checkout page and signup read it here,
 * with the public columns only, to show "coming soon" or "offer ended" and take the signup. Nothing is sold.
 */
import { PRODUCT_PUBLIC_COLUMNS_CSV } from '@/lib/product-columns';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Product } from '@/types';

export async function findWaitlistProduct(by: { slug: string } | { id: string }): Promise<Product | null> {
  const now = new Date().toISOString();
  const [column, value] = Object.entries(by)[0];
  const { data, error } = await createAdminClient().from('products').select(PRODUCT_PUBLIC_COLUMNS_CSV)
    .eq(column, value).eq('is_active', true).eq('enable_waitlist', true).is('archived_at', null)
    .or(`available_from.gt."${now}",available_until.lt."${now}"`)
    .maybeSingle();
  if (error) console.error('[waitlist-product] Read failed:', error.message);
  return data as unknown as Product | null;
}
