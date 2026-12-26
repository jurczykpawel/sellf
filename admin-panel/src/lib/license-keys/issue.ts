import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import { normalizePurchaseEmail } from '@/lib/checkout/normalize-email';
import type { Json } from '@/types/database';

import { signLicense, type LicenseClaims } from '@/lib/license-keys/format';
import { normalizeLicenseDomain } from '@/lib/license-keys/domain';
import { loadActiveSellerKey } from '@/lib/license-keys/keys';
import { checkFeature } from '@/lib/license/resolve';
import {
  customFieldClaimName,
  PREDEFINED_CUSTOM_FIELDS,
  validateCustomFieldDefinitions,
  validateCustomFieldValues,
} from '@/lib/validations/custom-checkout-fields';

export interface IssueLicenseInput {
  productId: string;
  email: string;
  userId: string | null;
  orderId: string;
  accessGrantId?: string;
  /** The bundle whose free claim asks for this component license. */
  claimedBundleId?: string;
  bundleMailId?: string;
  /** End of the access the license comes with (ISO); the license never outlives it. */
  accessExpiresAt?: string | null;
  locale?: 'pl' | 'en';
  customFieldValues?: Record<string, string>;
  domain?: string;
  source?: 'purchase' | 'manual' | 'api';
}

interface ProductLicenseRow {
  seller_id: string | null;
  slug: string;
  issue_license_on_purchase: boolean;
  license_tier: string | null;
  license_duration_days: number | null;
  custom_checkout_fields: unknown;
}

export interface IssueLicenseResult {
  id?: string;
  token: string;
  kid: string;
  sellerId: string;
  expiresAt: string | null;
  /** The license already existed for this order (idempotent retry or a lost race): nothing new was written. */
  reused?: boolean;
}

/**
 * Seller-initiated issuance (panel, API v1): the license row, its license.issued event (insert
 * trigger) and this audit entry commit in ONE transaction (issue_license_with_audit). The RPC adds
 * license_id, product_id, email, domain, kid and access_grant_id to `values`.
 */
export interface IssueLicenseAudit {
  /** Auth user UUID of the admin (audit_log.performed_by references auth.users). */
  performedBy: string;
  values: Record<string, Json>;
}

/**
 * A license's `exp` (seconds): the product's validity counted from issuance, ended earlier by the end of
 * the access it comes with; null when neither limits it.
 */
export function licenseExpiry(iat: number, durationDays: number | null, accessExpiresAt?: string | null): number | null {
  const productExp = durationDays ? iat + durationDays * 86400 : null;
  const accessExp = accessExpiresAt ? Math.floor(new Date(accessExpiresAt).getTime() / 1000) : null;
  return accessExp !== null && (productExp === null || accessExp < productExp) ? accessExp : productExp;
}

/**
 * Issue a signed license for a completed purchase. Returns the license token
 * plus the kid and seller ID needed to build a JWKS verification URL, or null
 * when the product has issuance disabled, is unknown, or the seller has no
 * active key. Idempotent on (order_id, product_id): a retry returns the
 * already-issued result without signing or inserting again.
 */
export async function issueLicense(
  admin: SupabaseClient,
  input: IssueLicenseInput,
  opts: { now?: Date; scopeToProductFields?: boolean; audit?: IssueLicenseAudit } = {},
): Promise<IssueLicenseResult | null> {
  input = { ...input, email: normalizePurchaseEmail(input.email) };
  if (!(await checkFeature('license-key-issuance', { dataClient: admin }))) return null;

  const existingResult = await admin
    .from('issued_licenses')
    .select('id, license_key, kid, seller_id, expires_at')
    .eq('order_id', input.orderId)
    .eq('product_id', input.productId)
    .maybeSingle();
  const existing = (existingResult.data ?? null) as { id?: string; license_key: string; kid: string; seller_id: string; expires_at?: string | null } | null;
  if (existing) return { id: existing.id, token: existing.license_key, kid: existing.kid, sellerId: existing.seller_id, expiresAt: existing.expires_at ?? null, reused: true };

  const productResult = await admin
    .from('products')
    .select('seller_id, slug, issue_license_on_purchase, license_tier, license_duration_days, custom_checkout_fields')
    .eq('id', input.productId)
    .maybeSingle();
  const product = (productResult.data ?? null) as ProductLicenseRow | null;
  if (!product || !product.issue_license_on_purchase) return null;
  if (!product.seller_id) {
    console.warn('[issueLicense] product.seller_id is null — license skipped. Run the backfill migration to fix existing products.');
    return null;
  }

  const key = await loadActiveSellerKey(admin, product.seller_id);
  if (!key) return null;

  const iat = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const exp = licenseExpiry(iat, product.license_duration_days, input.accessExpiresAt);
  const claims: LicenseClaims = {
    v: 1,
    kid: key.kid,
    product: product.slug,
    email: input.email,
    order: input.orderId,
    tier: product.license_tier,
    iat,
    exp,
  };
  if (input.domain !== undefined) {
    const domain = normalizeLicenseDomain(input.domain);
    if (!domain) throw new Error('issueLicense: Invalid domain');
    claims.domain = domain;
  }

  const definitions = validateCustomFieldDefinitions(product.custom_checkout_fields ?? []);
  if (!definitions.ok) {
    throw new Error('issueLicense: Invalid custom field definitions');
  }
  const submitted = input.customFieldValues;
  const productValues = opts.scopeToProductFields && submitted !== undefined
    ? Object.fromEntries(definitions.value.filter(field => Object.hasOwn(submitted, field.id)).map(field => [field.id, submitted[field.id]]))
    : submitted ?? {};
  const values = validateCustomFieldValues(
    definitions.value,
    productValues,
    { requireAll: input.customFieldValues !== undefined },
  );
  if (!values.ok) {
    throw new Error('issueLicense: Invalid custom field values');
  }
  for (const field of definitions.value) {
    const value = values.values[field.id];
    if (!value) continue;
    if (field.id === PREDEFINED_CUSTOM_FIELDS.license_domain.id) {
      claims.domain = value;
      continue;
    }
    const claim = customFieldClaimName(field.id);
    if (claim) claims[claim] = value;
  }
  const token = signLicense(claims, key.privateKeyPem);

  // license.issued is captured by the insert trigger (20261103160000_license_events.sql).
  // Expiry changes are captured by the license.updated database trigger.
  const licenseId = randomUUID();
  const row = {
    id: licenseId,
    seller_id: product.seller_id,
    // Frozen at issuance: keeps the JWKS/CRL lookup working for this license even if
    // the seller's account is later deleted (seller_id -> NULL).
    original_seller_id: product.seller_id,
    product_id: input.productId,
    email: input.email,
    user_id: input.userId,
    order_id: input.orderId,
    ...(input.accessGrantId ? { access_grant_id: input.accessGrantId } : {}),
    ...(input.bundleMailId ? { bundle_mail_batch: input.bundleMailId } : {}),
    ...(input.claimedBundleId ? { claimed_bundle_id: input.claimedBundleId } : {}),
    ...(input.locale ? { customer_locale: input.locale } : {}),
    kid: key.kid,
    license_key: token,
    expires_at: exp ? new Date(exp * 1000).toISOString() : null,
    issuance_source: input.source ?? 'purchase',
    license_domain: claims.domain ?? null,
  };
  const { error } = opts.audit
    ? await admin.rpc('issue_license_with_audit', { p_license: row, p_performed_by: opts.audit.performedBy, p_audit_values: opts.audit.values })
    : await admin.from('issued_licenses').insert(row);

  if (error) {
    // 23505 = unique_violation: concurrent webhook delivered the same event.
    // Re-read the row inserted by the other request and return it idempotently.
    if (error.code === '23505') {
      const raceResult = await admin
        .from('issued_licenses')
        .select('id, license_key, kid, seller_id, expires_at')
        .eq('order_id', input.orderId)
        .eq('product_id', input.productId)
        .maybeSingle();
      const winner = (raceResult.data ?? null) as { id?: string; license_key: string; kid: string; seller_id: string; expires_at?: string | null } | null;
      if (winner) return { id: winner.id, token: winner.license_key, kid: winner.kid, sellerId: winner.seller_id, expiresAt: winner.expires_at ?? null, reused: true };
    }
    throw new Error(`issueLicense: ${error.message}`);
  }

  return { id: licenseId, token, kid: key.kid, sellerId: product.seller_id, expiresAt: exp ? new Date(exp * 1000).toISOString() : null };
}
