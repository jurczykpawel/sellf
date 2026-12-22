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

import { createHmac } from 'node:crypto';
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

export async function attributionRequestContext(headers: Headers): Promise<AttributionRequestContext> {
  const config = await getPublicIntegrationsConfig().catch(() => null);
  return {
    trustedConsent: trustedRequestConsent(config as ConsentModeConfig | null, headers.get('cookie')),
    userAgent: headers.get('user-agent'),
    country: headers.get('cf-ipcountry') ?? headers.get('x-vercel-ip-country'),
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
  const consent = config
    ? resolveRequestConsent(config, headers.get('cookie'), config.consent_provider === 'external' ? declared : undefined)
    : 'none';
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
 * Reference for a guest free signup: the grant happens later, after the magic link, so the
 * pending payload is keyed by product + HMAC-SHA256(server secret, e-mail). Keyed so a dictionary
 * of e-mail addresses cannot reverse it; throws without the secret (no fallback).
 */
export function freeAttributionRef(productSlug: string, email: string): string {
  const secret = process.env.APP_ENCRYPTION_KEY;
  if (!secret) throw new Error('Missing APP_ENCRYPTION_KEY');
  const digest = createHmac('sha256', secret).update(`attribution-free:${email.trim().toLowerCase()}`).digest('hex');
  return `free:${productSlug}:${digest}`;
}

/** Stores a guest free-signup source until the magic-link grant claims it. Never throws. */
export async function storeFreeCheckoutAttribution(
  db: Db,
  productSlug: string,
  email: string,
  raw: unknown,
  ctx: AttributionRequestContext,
): Promise<void> {
  let ref: string;
  try { ref = freeAttributionRef(productSlug, email); } catch (error) {
    console.error('[storeFreeCheckoutAttribution] Error:', error instanceof Error ? error.message : 'Unknown error');
    return;
  }
  await storeCheckoutAttribution(db, [ref], raw, ctx);
}

/** Turns a pending guest free-signup source into the free-access snapshot once access is granted. */
export async function claimFreeAttribution(
  db: Db,
  productId: string,
  userId: string,
  productSlug: string,
  email: string,
): Promise<void> {
  try {
    const ref = freeAttributionRef(productSlug, email);
    const { error } = await db.rpc('record_free_attribution_from_ref', {
      p_product: productId, p_user: userId, p_ref: ref,
    });
    if (error) console.error('[claimFreeAttribution] Error:', error.message);
  } catch (error) {
    console.error('[claimFreeAttribution] Error:', error instanceof Error ? error.message : 'Unknown error');
  }
}
