/**
 * Stripe Tax Rate Manager
 *
 * Manages creation and caching of immutable Stripe Tax Rate objects.
 * Tax Rates in Stripe cannot be updated (percentage, inclusive, country are fixed),
 * so we create new ones when settings change and cache their IDs.
 *
 * Cache is stored in shop_config.stripe_tax_rate_cache JSONB.
 *
 * @see https://stripe.com/docs/api/tax_rates
 */

import { getStripeServer } from '@/lib/stripe/server';
import { revalidateTag } from 'next/cache';
import { getShopConfig } from '@/lib/actions/shop-config';
import { isDemoMode } from '@/lib/demo-guard';
import { publicCacheKey } from '@/lib/public-cache';
import { cacheDel } from '@/lib/redis/cache';
import { createAdminClient } from '@/lib/supabase/admin';

// ===== TYPES =====

interface TaxRateParams {
  percentage: number;
  inclusive: boolean;
  displayName?: string;
  country?: string;
}

// ===== CACHE KEY =====

function buildCacheKey(percentage: number, inclusive: boolean): string {
  return `${percentage.toFixed(2)}_${inclusive ? 'inclusive' : 'exclusive'}`;
}

// ===== IN-FLIGHT DEDUPLICATION =====

// Prevents duplicate Stripe API calls when multiple line items share the same tax rate
// within a single checkout request. Map is keyed by cacheKey, value is the pending promise.
const inFlightRequests = new Map<string, Promise<string>>();

// ===== CACHE WRITE =====

/** One write at a time, so two rates resolved together do not overwrite each other. */
let saving: Promise<void> = Promise.resolve();

/** Written with the service role: a buyer's checkout creates rates too. A failure never stops it. */
function rememberTaxRate(cacheKey: string, taxRateId: string): Promise<void> {
  if (isDemoMode()) return Promise.resolve();
  return (saving = saving.then(async () => {
    try {
      const admin = createAdminClient();
      const { data: config, error: readError } = await admin.from('shop_config').select('id,stripe_tax_rate_cache').maybeSingle();
      if (readError) throw new Error(readError.message);
      const stripe_tax_rate_cache = { ...(config?.stripe_tax_rate_cache as Record<string, string> | null), [cacheKey]: taxRateId };
      const { error } = config
        ? await admin.from('shop_config').update({ stripe_tax_rate_cache, updated_at: new Date().toISOString() }).eq('id', config.id)
        : await admin.from('shop_config').insert({ stripe_tax_rate_cache });
      if (error) throw new Error(error.message);
      await cacheDel(publicCacheKey(['shop-config']));
      revalidateTag('shop-config', { expire: 0 });
    } catch (error) {
      console.error('[tax-rate] Could not remember the Stripe tax rate:', error instanceof Error ? error.message : error);
    }
  }));
}

// ===== GET OR CREATE =====

/**
 * Get or create a Stripe Tax Rate for the given parameters.
 * Checks cache first; creates new if not found or if cached ID is invalid.
 * Uses in-flight deduplication to avoid N+1 calls for the same rate within a request.
 */
export async function getOrCreateStripeTaxRate(params: TaxRateParams): Promise<string> {
  const { percentage, inclusive, displayName = 'VAT', country } = params;
  const cacheKey = buildCacheKey(percentage, inclusive);

  // Deduplicate concurrent requests for the same tax rate
  const existing = inFlightRequests.get(cacheKey);
  if (existing) return existing;

  const promise = _resolveStripeTaxRate(cacheKey, percentage, inclusive, displayName, country);
  inFlightRequests.set(cacheKey, promise);

  try {
    return await promise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

async function _resolveStripeTaxRate(
  cacheKey: string,
  percentage: number,
  inclusive: boolean,
  displayName: string,
  country?: string,
): Promise<string> {
  const shopConfig = await getShopConfig();
  const cache: Record<string, string> = (shopConfig?.stripe_tax_rate_cache as Record<string, string>) || {};

  // Check cache — validate the cached ID still exists and matches
  if (cache[cacheKey]) {
    try {
      const stripe = await getStripeServer();
      const existing = await stripe.taxRates.retrieve(cache[cacheKey]);
      if (existing.active && existing.percentage === percentage && existing.inclusive === inclusive) {
        return cache[cacheKey];
      }
    } catch {
      // Cache entry invalid (deleted, archived, or Stripe error) — create new
    }
  }

  // Create new Stripe Tax Rate
  const stripe = await getStripeServer();
  const taxRate = await stripe.taxRates.create({
    display_name: displayName,
    percentage,
    inclusive,
    ...(country && { country }),
    description: `${displayName} ${percentage}% (${inclusive ? 'inclusive' : 'exclusive'})`,
  });

  await rememberTaxRate(cacheKey, taxRate.id);

  return taxRate.id;
}

// ===== SUBSCRIPTION LINE TAX RATE =====

/**
 * Resolve the manual Stripe TaxRate id for a SUBSCRIPTION line in `local` tax mode.
 *
 * Mirrors the one-time line builder (checkout-line-items.ts) so both flows treat tax the
 * same way: a manual rate is attached ONLY for a real (>0) rate on a NON-exempt product.
 * Returns `undefined` — so no `tax_rates` are sent — for:
 *   - `stripe_tax` mode (Stripe Tax computes per the buyer's jurisdiction),
 *   - VAT-exempt ("zw.") products (no VAT at all — distinct from a 0% rate),
 *   - a 0 / unset rate.
 * `inclusive` comes from `price_includes_vat` (brutto = inclusive, netto = exclusive).
 * `resolveTaxRate` is injected for testability; defaults to getOrCreateStripeTaxRate.
 */
export async function resolveLocalSubscriptionTaxRateId(
  params: {
    taxMode: 'local' | 'stripe_tax';
    vatRate: number | null | undefined;
    priceIncludesVat: boolean;
    vatExempt: boolean | null | undefined;
  },
  resolveTaxRate: (p: { percentage: number; inclusive: boolean }) => Promise<string> = getOrCreateStripeTaxRate,
): Promise<string | undefined> {
  if (params.taxMode !== 'local') return undefined;
  if (params.vatExempt) return undefined;
  if (!params.vatRate || params.vatRate <= 0) return undefined;
  return resolveTaxRate({ percentage: params.vatRate, inclusive: params.priceIncludesVat });
}
