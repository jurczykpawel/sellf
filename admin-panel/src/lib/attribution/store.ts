/**
 * Server helpers that hand checkout attribution to the database.
 *
 * Paid flows store the payload under every checkout reference they know (Stripe session /
 * intent / subscription id and the order reference written to metadata `sf_attr_ref`); the
 * payment_transactions trigger turns it into an immutable snapshot when the order becomes a
 * purchase. Free grants are recorded directly. Initial collection is best effort. The final consent write must succeed before confirmation.
 *
 * @see supabase/migrations/20261110235906_release_2026_11_0_fulfillment_orders.sql
 */

import { normalizeAttribution } from '@/lib/attribution/normalize';
import { resolveRequestConsent, trustedRequestConsent } from '@/lib/consent/server';
import { getPublicIntegrationsConfig } from '@/lib/integrations/public-config';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConsentModeConfig } from '@/lib/consent/external/settings';
import type { AttributionRequestContext } from '@/lib/attribution/normalize';
import type { Database, Json } from '@/types/database';

type Db = Pick<SupabaseClient<Database>, 'rpc'>;

/** Metadata key linking an order (Stripe metadata / payment_transactions.metadata) to its pending attribution. */
export const ATTRIBUTION_REF_KEY = 'sf_attr_ref';

/**
 * `page: 'seller'` is the embed on a seller's own site: the shop's banner cookie is not sent there, so
 * the level declared by `window.sellfAttributionConsent` counts. On the shop's own pages the server decides.
 */
export async function attributionRequestContext(headers: Headers, page: 'shop' | 'seller' = 'shop'): Promise<AttributionRequestContext> {
  const config = await getPublicIntegrationsConfig().catch(() => null) as ConsentModeConfig | null;
  const cookie = headers.get('cookie');
  // With a named client address header, cf-ipcountry counts only when that header is Cloudflare's.
  const named = process.env.CLIENT_IP_HEADER?.trim().toLowerCase();
  const cloudflare = named === 'cf-connecting-ip';
  const cfCountry = !named || cloudflare ? headers.get('cf-ipcountry') : null;
  return {
    trustedConsent: trustedRequestConsent(config, cookie) ?? (page === 'shop' && config?.consent_provider !== 'external' ? 'none' : null),
    userAgent: headers.get('user-agent'),
    country: cloudflare ? cfCountry : cfCountry ?? headers.get('x-vercel-ip-country'),
  };
}

export async function storeCheckoutAttribution(
  db: Db,
  refs: Array<string | null | undefined>,
  raw: unknown,
  ctx: AttributionRequestContext,
): Promise<void> {
  const payload = normalizeAttribution(raw, ctx) as unknown as Json;
  const unique = [...new Set(refs.filter((r): r is string => typeof r === 'string' && r.length > 0 && r.length <= 255))];
  await Promise.all(unique.map(async (ref) => {
    try {
      const { error } = await db.rpc('store_checkout_attribution', { p_ref: ref, p_payload: payload });
      if (error) console.error('[storeCheckoutAttribution] Error:', error.message);
    } catch (error) {
      console.error('[storeCheckoutAttribution] Error:', error instanceof Error ? error.message : 'Unknown error');
    }
  }));
}

/** The purchase trigger can pick either reference. Apply the current consent to both. */
export async function refreshCheckoutConsent(
  db: Db,
  stripeObjectId: string,
  metadata: Record<string, string>,
  headers: Headers,
  declared: unknown,
): Promise<boolean> {
  const config: ConsentModeConfig | null = await getPublicIntegrationsConfig();
  const consent = config ? resolveRequestConsent(config, headers.get('cookie'), declared) : 'none';
  const refs = [stripeObjectId, metadata[ATTRIBUTION_REF_KEY], metadata.subscription_id].filter(Boolean);
  const { data, error } = await db.rpc('refresh_checkout_consent', {
    p_refs: refs,
    p_consent: consent,
  });
  if (error || !data) {
    console.error('[refreshCheckoutConsent] Error:', error?.code ?? 'No pending attribution');
    return false;
  }
  return true;
}

export async function recordFreeAttribution(
  db: Db,
  productId: string,
  userId: string,
  raw: unknown,
  ctx: AttributionRequestContext,
): Promise<void> {
  try {
    const { error } = await db.rpc('record_free_attribution', {
      p_product: productId, p_user: userId, p_payload: normalizeAttribution(raw, ctx) as unknown as Json,
    });
    if (error) console.error('[recordFreeAttribution] Error:', error.message);
  } catch (error) {
    console.error('[recordFreeAttribution] Error:', error instanceof Error ? error.message : 'Unknown error');
  }
}

/**
 * Reference for a guest free signup: the grant happens later, after the magic link, so the pending
 * payload is kept under the grant request id that the mailed link carries. Another request for the
 * same address has its own id and cannot replace it.
 */
function freeAttributionRef(productSlug: string, grantRequestId: string): string {
  return `free:${productSlug}:${grantRequestId}`;
}

/** Stores a guest free-signup source until the magic-link grant claims it. Never throws. */
export async function storeFreeCheckoutAttribution(
  db: Db,
  productSlug: string,
  grantRequestId: string | undefined,
  raw: unknown,
  ctx: AttributionRequestContext,
): Promise<void> {
  if (!grantRequestId) return;
  await storeCheckoutAttribution(db, [freeAttributionRef(productSlug, grantRequestId)], raw, ctx);
}

/**
 * Turns a pending guest free-signup source into the free-access snapshot once access is granted.
 * A link without a request id claims an empty reference: the snapshot has no source.
 */
export async function claimFreeAttribution(
  db: Db,
  productId: string,
  userId: string,
  productSlug: string,
  grantRequestId: string | undefined,
): Promise<void> {
  try {
    const { error } = await db.rpc('record_free_attribution_from_ref', {
      p_product: productId, p_user: userId, p_ref: freeAttributionRef(productSlug, grantRequestId ?? ''),
    });
    if (error) console.error('[claimFreeAttribution] Error:', error.message);
  } catch (error) {
    console.error('[claimFreeAttribution] Error:', error instanceof Error ? error.message : 'Unknown error');
  }
}
