/** License options shared by the panel and user-access API, and the license a manual access grant carries. */
import { z } from 'zod';
import { hasScope } from '@/lib/api/api-keys';
import { API_SCOPES } from '@/lib/api/scope-constants';
import { parseLicenseClaims, signLicense } from '@/lib/license-keys/format';
import { licenseExpiry } from '@/lib/license-keys/issue';
import { loadActiveSellerKey } from '@/lib/license-keys/keys';
import { sendLicenseMail } from '@/lib/license-keys/license-mail';
import { licenseRequestSchema, issueRequestedLicense } from '@/lib/license-keys/request';
import { mutateAccess, mutateAccessAudited } from '@/lib/services/business-events';
import type { LicenseRequestResult } from '@/lib/license-keys/request';
import type { EventActor } from '@/lib/services/business-events';
import type { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';

type AdminClient = ReturnType<typeof createAdminClient>;

export const accessLicenseSchema = z.object({
  issue_license: z.boolean().default(true),
  revoke_license: z.boolean().default(true),
  license: licenseRequestSchema.pick({ domain: true, customFieldValues: true, locale: true }).optional(),
});
/** The order id of the license a free claim issues; it has no link to the access row. */
export const freeClaimOrderId = (userId: string, productId: string): string => `free_${userId}_${productId}`;

export function canManageAccessLicense(scopes: string[]): boolean {
  return hasScope(scopes, API_SCOPES.LICENSES_WRITE);
}

/**
 * Order identity of the license a grant should carry now: its active license's, the grant's own for the
 * first one, or the next numbered one (access_<grant>.<n>) after a revocation or when `next` asks for a
 * replacement. A new identity keeps the revoked key on the revocation list without listing the new key.
 */
async function grantLicenseOrder(admin: AdminClient, accessId: string, next = false): Promise<{ orderId: string } | { error: string }> {
  const { data, error } = await admin.from('issued_licenses').select('order_id,revoked_at').eq('access_grant_id', accessId);
  if (error) return { error: 'Access license unavailable' };
  const active = data.find(license => !license.revoked_at);
  if (active && !next) return { orderId: active.order_id };
  return { orderId: data.length ? `access_${accessId}.${data.length}` : `access_${accessId}` };
}

export interface ClaimOrder { orderId: string; accessGrantId?: string }

/**
 * Order number of the license a free claim of `productId` carries: the claim's own, also inside a free bundle.
 * A claim whose license was revoked gets a new one only when the access was given again after that.
 */
export async function claimLicenseOrder(admin: AdminClient, input: { userId: string; productId: string; access?: { id: string; grantedAt: string } }): Promise<ClaimOrder> {
  const { userId, productId, access } = input;
  const own = freeClaimOrderId(userId, productId);
  const { data, error } = await admin.from('issued_licenses').select('order_id,revoked_at').eq('product_id', productId)
    .or(access ? `order_id.eq.${own},access_grant_id.eq.${access.id}` : `order_id.eq.${own}`).order('issued_at');
  if (error) console.error('[free-access] Earlier license unavailable');
  if (!data?.length) return { orderId: own };
  const active = data.find(license => !license.revoked_at);
  if (active) return { orderId: active.order_id };
  const revokedAt = Math.max(...data.map(license => Date.parse(license.revoked_at!)));
  if (!access || Date.parse(access.grantedAt) <= revokedAt) return { orderId: data.at(-1)!.order_id };
  const requested = await admin.from('user_product_access').update({ license_requested: true }).eq('id', access.id);
  if (requested.error) console.error('[free-access] License request unavailable');
  const next = await grantLicenseOrder(admin, access.id);
  return 'error' in next ? { orderId: own } : { orderId: next.orderId, accessGrantId: access.id };
}

export async function issueAccessLicense(
  admin: AdminClient,
  input: { userId: string; productId: string; accessId: string; actorUserId: string; source: 'manual' | 'api'; origin: string; license?: z.infer<typeof accessLicenseSchema>['license'] },
): Promise<LicenseRequestResult> {
  const access = await admin.from('user_product_access').select('id,license_requested,access_expires_at').eq('id', input.accessId).eq('user_id', input.userId).eq('product_id', input.productId).maybeSingle();
  if (access.error || !access.data?.license_requested) return { ok: false as const, status: 409 as const, error: 'Access grant is not available for license issuance' };
  const order = await grantLicenseOrder(admin, input.accessId);
  if ('error' in order) return { ok: false as const, status: 500 as const, error: order.error };
  const buyer = await admin.auth.admin.getUserById(input.userId);
  if (buyer.error || !buyer.data.user?.email) return { ok: false as const, status: 400 as const, error: 'User email is required for license issuance' };
  return issueRequestedLicense({ productId: input.productId, email: buyer.data.user.email, ...input.license }, {
    actorUserId: input.actorUserId, source: input.source, origin: input.origin,
    accessGrantId: input.accessId, accessOrderId: order.orderId, accessExpiresAt: access.data.access_expires_at, userId: input.userId,
  });
}

/** True when a repeated grant replaces a license revoked by hand: the grant has none active, only revoked ones. */
export async function grantLicenseWasRevoked(admin: AdminClient, accessId: string): Promise<boolean> {
  const { data, error } = await admin.from('issued_licenses').select('revoked_at').eq('access_grant_id', accessId);
  if (error) throw new Error('Access license unavailable');
  return data.length > 0 && data.every(license => license.revoked_at);
}

/** Error code when a grant's license must be signed again and the seller has no active signing key. */
const LICENSE_SIGNING_KEY_MISSING = 'LICENSE_SIGNING_KEY_MISSING';
/** Error code (PT409) when the grant's license changed between reading and saving, also after the one retry. */
const ACCESS_LICENSE_CHANGED = 'PT409';
const LICENSE_SIGNING_KEY_MISSING_MESSAGE = 'The access carries a license and the seller has no active license signing key (Settings → License), so the access was not changed.';

/**
 * The 409 every caller of updateGrantAccess answers when it changed nothing for a reason the admin can act
 * on (activate a signing key; read the access again and repeat). Null for any other error.
 */
export function grantAccessConflict(error: { code?: string } | null | undefined): { code: typeof LICENSE_SIGNING_KEY_MISSING | 'CONFLICT'; message: string } | null {
  if (error?.code === LICENSE_SIGNING_KEY_MISSING) return { code: LICENSE_SIGNING_KEY_MISSING, message: LICENSE_SIGNING_KEY_MISSING_MESSAGE };
  if (error?.code === ACCESS_LICENSE_CHANGED) return { code: 'CONFLICT', message: 'The access changed at the same time; read it again and repeat the change.' };
  return null;
}

/** The re-signed license of a grant; `order_id` marks a replacement under a new order identity. */
interface GrantLicenseRenewal { id: string; previous_key: string; license_key: string; kid: string; expires_at: string | null; order_id?: string }

/**
 * The grant's active license and the end it should carry for this access end (same issue time; the product's
 * validity counted from issuance still caps it). Null when it has no active license or already ends then.
 */
export async function grantLicenseChange(admin: AdminClient, accessId: string, accessExpiresAt: string | null) {
  const { data: license, error } = await admin.from('issued_licenses').select('id,license_key,expires_at,seller_id,products(license_duration_days)')
    .eq('access_grant_id', accessId).is('revoked_at', null).maybeSingle();
  if (error) throw new Error('Access license unavailable');
  if (!license) return null;
  const claims = parseLicenseClaims(license.license_key);
  if (!claims) throw new Error('Access license unreadable');
  const exp = licenseExpiry(claims.iat, license.products?.license_duration_days ?? null, accessExpiresAt);
  const expiresAt = exp === null ? null : new Date(exp * 1000).toISOString();
  if (exp === claims.exp && (license.expires_at === null ? expiresAt === null : expiresAt !== null && Date.parse(license.expires_at) === Date.parse(expiresAt))) return null;
  return { license, claims, exp, expiresAt };
}

/**
 * The grant's active license signed to end with the access (other claims kept). A later end re-signs it under
 * the same order. An earlier end replaces it under the next order identity, so the old key, which still
 * verifies offline until its own end, goes on the revocation list. Null when there is nothing to change.
 */
async function renewGrantLicense(admin: AdminClient, accessId: string, accessExpiresAt: string | null): Promise<GrantLicenseRenewal | null | typeof LICENSE_SIGNING_KEY_MISSING> {
  const change = await grantLicenseChange(admin, accessId, accessExpiresAt);
  if (!change) return null;
  const { license, claims, exp, expiresAt } = change;
  const key = license.seller_id ? await loadActiveSellerKey(admin, license.seller_id) : null;
  if (!key) return LICENSE_SIGNING_KEY_MISSING;
  const shortened = exp !== null && (claims.exp === null || exp < claims.exp);
  const order = shortened ? await grantLicenseOrder(admin, accessId, true) : null;
  if (order && 'error' in order) throw new Error(order.error);
  const signed = { ...claims, kid: key.kid, exp, ...(order ? { order: order.orderId } : {}) };
  return { id: license.id, previous_key: license.license_key, license_key: signLicense(signed, key.privateKeyPem), kid: key.kid, expires_at: expiresAt, ...(order ? { order_id: order.orderId } : {}) };
}

/**
 * Mail the buyer the saved key that replaced (new order) or re-signed (same order, new end) their grant
 * license, with the policy and retry queue of every license mail: once per order, a re-signed key once per
 * end. Never fails the access change it follows.
 */
async function mailChangedGrantLicense(admin: AdminClient, accessId: string, change: { licenseId: string; orderId?: string }): Promise<void> {
  const query = admin.from('issued_licenses').select('email,user_id,license_key,customer_locale,products(slug,name)').eq('access_grant_id', accessId);
  const { data, error } = await (change.orderId ? query.eq('order_id', change.orderId) : query.eq('id', change.licenseId)).maybeSingle();
  if (error || !data?.products || !data.email) { console.error('[access-license] Replacement key mail skipped: license unavailable'); return; }
  const locale = data.customer_locale === 'pl' || data.customer_locale === 'en' ? data.customer_locale : undefined;
  const delivery = await sendLicenseMail(admin, { userId: data.user_id, email: data.email, token: data.license_key, productSlug: data.products.slug,
    productName: (data.products.name ?? '').slice(0, 500), ...(locale ? { locale } : {}), renewed: !change.orderId });
  if (delivery === 'failed') console.error('[access-license] Replacement key mail failed');
}

/**
 * Change the end of a manual grant. The license the grant carries ends with the access, saved in the same
 * transaction (mutate_access): re-signed on a later end (license.updated), replaced on an earlier one
 * (license.revoked + license.issued); the new key is mailed to the buyer after the commit in both cases. Without an
 * active signing key nothing changes (LICENSE_SIGNING_KEY_MISSING). `keepLicense` changes the access alone.
 */
export async function updateGrantAccess(
  admin: AdminClient,
  input: { userId: string; accessId: string; values: { access_expires_at: string | null; access_duration_days?: number | null }; actor: EventActor; audit?: Record<string, Json>; keepLicense?: boolean },
) {
  const change = async () => {
    const renewal = input.keepLicense ? null : await renewGrantLicense(admin, input.accessId, input.values.access_expires_at);
    if (renewal === LICENSE_SIGNING_KEY_MISSING) return { data: null, error: { code: LICENSE_SIGNING_KEY_MISSING, message: LICENSE_SIGNING_KEY_MISSING_MESSAGE } };
    const values = { ...input.values, ...(renewal ? { grant_license: { ...renewal } } : {}) };
    const { data, error } = input.audit
      ? await mutateAccessAudited(admin, 'update', input.userId, input.actor.id, input.audit, values, input.accessId).single()
      : await mutateAccess(admin, 'update', input.userId, input.actor, values, input.accessId).single();
    return { data, error, changed: error || !renewal ? undefined : { licenseId: renewal.id, orderId: renewal.order_id } };
  };
  const first = await change();
  // The license changed between reading and saving (another change of the same grant): sign again once
  // on the saved state.
  const { changed, ...result } = first.error?.code === ACCESS_LICENSE_CHANGED ? await change() : first;
  if (changed) await mailChangedGrantLicense(admin, input.accessId, changed).catch(() => console.error('[access-license] Replacement key mail failed'));
  return result;
}
