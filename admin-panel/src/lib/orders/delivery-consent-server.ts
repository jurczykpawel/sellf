/**
 * The server's side of the consent to immediate delivery: the products come from the saved order, the record
 * is a snapshot of what the buyer saw. A payment already taken always settles; the refusal happens before it.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import { createHash } from 'node:crypto';
import { localizedFromConfig } from '@/lib/products/localized-metadata';
import type { ConsentGroup, DeliveryConsentProduct } from '@/lib/orders/delivery-consent';
import type { SupabaseClient } from '@supabase/supabase-js';

export const DELIVERY_CONSENT_PRODUCT_COLUMNS = 'id, name, content_config, sales_mode, delivery_consent_required, delivery_consent_text_pl, delivery_consent_text_en';

export type DeliveryConsentRecord = { required: false } | {
  required: true; acceptedAt: string; locale: 'pl' | 'en';
  items: (ConsentGroup & { version: string })[];
};

type StoredProduct = DeliveryConsentProduct & { content_config?: unknown };

export function localizedConsentProducts(products: StoredProduct[], locale: 'pl' | 'en'): DeliveryConsentProduct[] {
  return products.map(product => ({ ...product, name: localizedFromConfig(product.content_config, locale).name || product.name }));
}

/** Products of the order saved under this Stripe object: the main one and its add-ons (a bundle counts as itself). */
export async function orderConsentProducts(db: SupabaseClient, column: 'session_id' | 'stripe_payment_intent_id', stripeObjectId: string): Promise<StoredProduct[]> {
  const { data, error } = await db.from('payment_line_items')
    .select(`item_type, products!inner(${DELIVERY_CONSENT_PRODUCT_COLUMNS}), payment_transactions!inner(${column})`)
    .eq(`payment_transactions.${column}`, stripeObjectId);
  if (error) throw new Error('Order products unavailable');
  const lines = (data ?? []) as unknown as { item_type: string; products: StoredProduct }[];
  // The main product first, as the checkout lists it.
  return [...lines].sort((a, b) => Number(a.item_type !== 'main_product') - Number(b.item_type !== 'main_product')).map(line => line.products);
}

export function consentRecord(groups: ConsentGroup[], locale: 'pl' | 'en', now = new Date()): DeliveryConsentRecord {
  if (!groups.length) return { required: false };
  return { required: true, acceptedAt: now.toISOString(), locale,
    items: groups.map(group => ({ ...group, version: createHash('sha256').update(group.text).digest('hex').slice(0, 12) })) };
}
