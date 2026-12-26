/**
 * Shared bundle-order helpers for the purchase-completion emitters.
 *
 * All completion paths resume license issuance and durable endpoint delivery from
 * the canonical transaction. Licenses are idempotent per order/product and each
 * endpoint delivery is deduplicated independently by the webhook queue.
 *
 * @see src/app/api/webhooks/stripe/onetime-handlers.ts
 * @see src/lib/payment/verify-payment.ts
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { issueLicense } from '@/lib/license-keys/issue';
import type { PurchaseWebhookData } from '@/lib/services/webhook-payload';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';

type AnySupabaseClient = SupabaseClient<any, any, any>;

/**
 * Resolve a bundle's component product ids (ordered by display_order). Returns [] for a
 * non-bundle product (no rows). Query failures request another fulfillment attempt.
 */
export async function resolveComponentProductIds(
  supabase: AnySupabaseClient,
  productId: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from('bundle_items')
    .select('component_product_id')
    .eq('bundle_product_id', productId)
    .order('display_order', { ascending: true });
  if (error) {
    console.error('[bundle-order] Failed to resolve bundle component ids:', error);
    throw new Error('Bundle components unavailable');
  }
  return (data ?? []).map((r: { component_product_id: string }) => r.component_product_id);
}

/**
 * Issue a license for every licensable product in the order (`[productId, ...componentIds]`)
 * and return the collected `licenses[]`. Idempotent per (order_id, product_id) via issueLicense;
 * products without issuance enabled simply yield no entry.
 */
export async function issueLicensesForOrder(
  supabase: AnySupabaseClient,
  args: {
    productIds: string[];
    freeGrant?: { locale: 'pl' | 'en'; bundleMailId?: string };
    /** Free claims: products with their own order number, and the access row such a license is bound to. */
    claims?: Record<string, { orderId: string; accessGrantId?: string; claimedBundleId?: string }>;
    email: string;
    userId: string | null;
    orderId: string;
    customFieldValues?: Record<string, string>;
  },
): Promise<NonNullable<PurchaseWebhookData['licenses']>> {
  const siteUrl = getCanonicalOriginOrNull() ?? '';
  const licenses: NonNullable<PurchaseWebhookData['licenses']> = [];
  const issuedIds: (string | undefined)[] = [];
  const orderIds = new Set([args.orderId]);
  for (const pid of args.productIds) {
    const res = await issueLicense(supabase, {
      productId: pid,
      ...args.freeGrant,
      email: args.email,
      userId: args.userId,
      orderId: args.orderId,
      customFieldValues: args.customFieldValues,
      ...args.claims?.[pid],
    }, { scopeToProductFields: true }).catch((error: unknown) => {
      if (!args.freeGrant) throw error;
      const message = error instanceof Error ? error.message : '';
      const reason = /^issueLicense: Invalid (domain|custom field (definitions|values))$/.test(message)
        ? message : message.startsWith('issueLicense:') ? 'License persistence failed' : 'License signing failed';
      console.error('[free-access] License issuance failed', pid, reason);
      return null;
    });
    if (res) {
      issuedIds.push(res.id);
      orderIds.add(args.claims?.[pid]?.orderId ?? args.orderId);
      licenses.push({
        productId: pid,
        token: res.token,
        kid: res.kid,
        expiresAt: res.expiresAt,
        jwksUrl: `${siteUrl}/api/licenses/jwks?seller=${res.sellerId}`,
      });
    }
  }
  if (!licenses.length) return licenses;
  // A license issued during an open or lost dispute is born revoked (20261103160000_license_events.sql).
  const revoked = await supabase.from('issued_licenses').select('id').in('order_id', [...orderIds]).not('revoked_at', 'is', null);
  if (revoked.error) throw new Error('License state unavailable');
  const revokedIds = new Set((revoked.data ?? []).map((row: { id: string }) => row.id));
  return licenses.filter((_, i) => !revokedIds.has(issuedIds[i] ?? ''));
}
