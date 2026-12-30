import 'server-only';
import { renewalQuote } from '@/lib/access/renewal-price';
import { readRenewalOffer } from '@/lib/access/renewal';
import { PRODUCT_PUBLIC_COLUMNS_CSV } from '@/lib/product-columns';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSafeSlug } from '@/lib/utils/product-urls';
import type { AccessRenewalDecision } from '@/lib/access/renewal';
import type { Product } from '@/types';

type PublicProduct = Pick<Product, 'id' | 'slug' | 'name' | 'available_until' | 'price_includes_vat' | 'vat_exempt'>;
export function expiredEntry(product: PublicProduct, expires: string, decision: AccessRenewalDecision) {
  const closed = !!product.available_until && Date.parse(product.available_until) <= Date.now();
  const reason = 'reason' in decision ? decision.reason : null;
  const offer = 'unit_price' in decision ? renewalQuote(decision) : null;
  return { id: product.id, name: product.name, slug: product.slug, expires, closed, reason, offer,
    net: product.price_includes_vat === false && !product.vat_exempt };
}
export type ExpiredEntry = ReturnType<typeof expiredEntry>;
export type RenewalQuote = NonNullable<ExpiredEntry['offer']>;

/** Outside the public sale window, only the expired grant of this signed-in account can supply the product. */
export async function expiredProduct(slug: string, userId: string) {
  if (!isSafeSlug(slug) || slug.length > 100) return null;
  const { data } = await createAdminClient().from('user_product_access')
    .select(`access_expires_at,product:products!inner(${PRODUCT_PUBLIC_COLUMNS_CSV})`)
    .eq('user_id', userId).eq('product.slug', slug).lte('access_expires_at', new Date().toISOString()).maybeSingle();
  const row = data as unknown as { product: Product; access_expires_at: string } | null;
  if (!row) return null;
  const decision = await readRenewalOffer(userId, row.product.id);
  return { product: row.product, entry: expiredEntry(row.product, row.access_expires_at, decision) };
}
