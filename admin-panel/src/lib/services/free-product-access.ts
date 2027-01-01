import { prepareFreeGrantRequest, validateFreeGrantFields } from '@/lib/services/free-grant-context';
import { emitFreeAccessLead, sendAddedBundleLicenses } from '@/lib/services/free-access-events';
import { CHECKOUT_EXPIRED } from '@/lib/checkout/request-error';
import { isMaintenanceActive } from '@/lib/maintenance/guard';
import type { SupabaseClient } from '@supabase/supabase-js';

/** SQLSTATE of the database refusing a new free grant during maintenance (grant_free_product_access). */
const MAINTENANCE_SQLSTATE = '55000';

export interface FreeProductInput {
  product: {
    id: string;
    slug: string;
  };
  user: {
    id: string;
    email: string;
  };
  /**
   * When set, this grant is driven by a full-discount coupon on a paid product.
   * The unified grant_free_product_access RPC validates the coupon internally
   * (via verify_coupon), enforces the full-discount rule, and records the
   * redemption + bumps the usage counter atomically with the UPA upsert.
   */
  couponCode?: string;
  customFieldValues?: Record<string, string>;
  grantRequestId?: string;
  locale?: 'pl' | 'en';
  deferLeadEvent?: boolean;
  /**
   * The caller verified a submission recorded before (a lead confirmation token), so the grant
   * completes it and is allowed during maintenance mode like a saved free-grant request.
   */
  completesSubmission?: boolean;
  /** From `claim_checkout`: no access once a newer checkout of the account claimed the product. */
  claim?: string;
}

export interface FreeProductAccessResult {
  alreadyHadAccess: boolean;
  accessGranted: boolean;
  otoInfo: Record<string, unknown> | null;
  error?: string;
  /** Refused because the shop is down for maintenance (answer 503, not "not free"). */
  maintenance?: true;
  /** A newer checkout of the account replaced this one. */
  replaced?: true;
}

/**
 * Grants free access to a product and generates an OTO coupon if configured.
 *
 * The unified public.grant_free_product_access RPC (run for the user by
 * grant_free_for_user, service role only) handles eligibility
 * across all three paths (price=0 / PWYW-free / full-discount coupon) in a
 * single atomic transaction, so the service stays thin: detect "already had
 * access", call the RPC (also for a repeat claim), generate OTO.
 *
 * Called from:
 *   - /api/public/products/[slug]/grant-access  (FreeProductForm + coupon redeem)
 *   - /auth/product-access                       (magic-link callback)
 *   - /p/[slug]/payment-status                  (fallback when user arrives without session_id)
 *
 * @param userClient   Authenticated client of `user` (their saved free-grant request)
 * @param adminClient  Service role client (access check, the claim, OTO generation)
 */
export async function grantFreeProductAccess(
  userClient: SupabaseClient<any, any>,
  adminClient: SupabaseClient<any, any>,
  { product, user, couponCode, customFieldValues, grantRequestId, locale, deferLeadEvent, completesSubmission, claim }: FreeProductInput,
): Promise<FreeProductAccessResult> {
  // 1. Pre-check for existing active access so callers can distinguish a fresh
  //    grant from a repeat click. The RPC would also short-circuit, but it
  //    returns plain TRUE either way — we need the flag for UI + analytics.
  const { data: existingAccess } = await adminClient
    .from('user_product_access')
    .select('access_expires_at')
    .eq('user_id', user.id)
    .eq('product_id', product.id)
    .single();

  let alreadyHadAccess = false;
  if (existingAccess) {
    const expiresAt = existingAccess.access_expires_at
      ? new Date(existingAccess.access_expires_at)
      : null;
    const isExpired = expiresAt && expiresAt < new Date();
    if (!isExpired) alreadyHadAccess = true;
  }

  // 2. Call the unified grant RPC. It handles:
  //    - coupon validation (via verify_coupon) + full-discount assertion
  //    - price=0 / PWYW-free eligibility
  //    - UPA upsert
  //    - coupon_redemptions insert + usage counter bump + reservation cleanup
  //    all in one transaction.
  //    During maintenance only a grant that completes a submission recorded before the break goes
  //    on: a saved free-grant request (found below) or one the caller verified (lead token).
  if (!alreadyHadAccess) {
    const refused: FreeProductAccessResult = { alreadyHadAccess: false, accessGranted: false, otoInfo: null, error: 'Down for maintenance', maintenance: true };
    let contextId = grantRequestId;
    if (customFieldValues !== undefined) {
      const prepared = await prepareFreeGrantRequest(adminClient, user.email, product.slug, customFieldValues);
      if (!prepared.ok && prepared.code === 'maintenance') return refused;
      if (!prepared.ok || prepared.productId !== product.id) return { alreadyHadAccess: false, accessGranted: false, otoInfo: null, error: 'Invalid checkout fields' };
      contextId = prepared.requestId; customFieldValues = prepared.values;
    } else {
      const context = await userClient.rpc('free_grant_context', { p_product_id: product.id, p_request_id: contextId });
      const saved = Array.isArray(context.data) ? context.data[0] : null;
      if (context.error || (contextId && !saved)) return { alreadyHadAccess: false, accessGranted: false, otoInfo: null, error: 'Checkout request unavailable' };
      const fields = await validateFreeGrantFields(adminClient, product.slug, saved?.custom_field_values ?? {});
      if (!fields.ok || fields.productId !== product.id) return { alreadyHadAccess: false, accessGranted: false, otoInfo: null, error: 'Invalid checkout fields' };
      contextId = saved?.request_id; customFieldValues = fields.values;
      if (!contextId && completesSubmission) {
        // Record the verified submission as a saved request (service role only), so the database,
        // which refuses NEW free grants during maintenance, completes it like any saved request.
        const recorded = await adminClient.rpc('prepare_free_grant', { p_email: user.email.trim().toLowerCase(), p_product_id: product.id, p_values: fields.values });
        if (recorded.error || !recorded.data) return { alreadyHadAccess: false, accessGranted: false, otoInfo: null, error: 'Checkout request unavailable' };
        contextId = recorded.data as string;
      }
      if (!contextId && await isMaintenanceActive()) return refused;
    }
    // The database takes claims from the server only, which has checked maintenance above.
    const { data: grantResult, error: grantError } = await adminClient.rpc('grant_free_for_user', {
      p_user_id: user.id, product_slug_param: product.slug, coupon_code_param: couponCode ?? null, p_request_id: contextId ?? null,
      p_checkout_claim: claim,
    });


    // The database refuses a new free grant while its maintenance switch is on (55000), also when
    // the switch flipped after the check above.
    if (grantError?.code === MAINTENANCE_SQLSTATE) return refused;
    if (grantError?.message === CHECKOUT_EXPIRED.code) return { alreadyHadAccess: false, accessGranted: false, otoInfo: null, ...CHECKOUT_EXPIRED, replaced: true };
    if (grantError) {
      console.error('[grantFreeProductAccess] RPC error:', grantError);
      return { alreadyHadAccess: false, accessGranted: false, otoInfo: null, error: 'Failed to grant access' };
    }

    if (!grantResult) {
      return {
        alreadyHadAccess: false,
        accessGranted: false,
        otoInfo: null,
        error: 'Failed to grant access - product may not be free or the coupon is invalid',
      };
    }
  }

  // A buyer who already holds the product still goes through the same database path as a direct API claim:
  // it gives the components of a free bundle an earlier failure left out, and records a claim of the product as a
  // source of its own while a bundle granted by hand gives it. It changes nothing the buyer sees; added bundle
  // licenses go out only when the database accepts the claim. During maintenance nothing is claimed (the database refuses every non-saved claim then).
  if (alreadyHadAccess && !(await isMaintenanceActive())) {
    const { data: accepted, error: repeatError } = await adminClient.rpc('grant_free_for_user', {
      p_user_id: user.id, product_slug_param: product.slug, coupon_code_param: couponCode ?? null, p_request_id: null,
    });
    if (repeatError && repeatError.code !== MAINTENANCE_SQLSTATE) console.error('[grantFreeProductAccess] repeat claim RPC error:', repeatError);
    else if (accepted === true) await sendAddedBundleLicenses(adminClient, { product, user, locale });
  }

  if (!alreadyHadAccess && !deferLeadEvent) await emitFreeAccessLead(adminClient, { product, user, customFieldValues, locale });

  // 3. Generate OTO coupon — runs for both new grants AND already-had-access cases.
  //    Idempotent: the partial unique index (oto_offer_id + allowed_emails WHERE transaction_id IS NULL)
  //    ensures the same coupon is returned on repeated calls.
  let otoInfo: Record<string, unknown> | null = null;
  try {
    const { data: otoResult, error: otoError } = await adminClient.rpc('generate_oto_coupon', {
      source_product_id_param: product.id,
      customer_email_param: user.email,
    });

    if (otoError) {
      console.error('[grantFreeProductAccess] OTO generation error:', otoError);
    } else {
      const otoResultObj = otoResult as Record<string, unknown> | null;
      if (otoResultObj?.has_oto) {
        otoInfo = otoResultObj;
      }
    }
  } catch (otoErr) {
    console.error('[grantFreeProductAccess] OTO generation exception:', otoErr);
  }

  return { alreadyHadAccess, accessGranted: true, otoInfo };
}
