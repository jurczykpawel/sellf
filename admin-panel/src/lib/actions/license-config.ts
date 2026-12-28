'use server'

import { revalidatePath } from 'next/cache'

import { withAdminAuth, type ActionResponse } from '@/lib/actions/admin-auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { isDemoMode, DEMO_MODE_ERROR } from '@/lib/demo-guard'
import { checkFeature } from '@/lib/license/resolve'
import {
  generateSellerKeypair,
  importSellerKey,
  publicFromPrivate,
  storeSellerKey,
  loadActivePublicKeyInfo,
  RevokedSigningKeyError,
} from '@/lib/license-keys/keys'
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url'

export interface ProductLicenseConfigInput {
  enabled: boolean
  tier: string | null
  durationDays: number | null
}

export interface SellerLicenseInfo {
  kid: string
  publicKeyPem: string
  jwksUrl: string
}

/**
 * Sets the per-product license issuance config (3 product columns).
 * Scoped to the authenticated seller's own products via seller_id.
 */
export async function setProductLicenseConfig(
  productId: string,
  input: ProductLicenseConfigInput,
): Promise<ActionResponse> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  // Input bounds — parity with the product DTO this standalone action bypasses.
  if (input.tier != null && input.tier.trim().length > 80) {
    return { success: false, error: 'Tier too long', errorCode: 'INVALID_INPUT' }
  }
  if (input.durationDays != null && (!Number.isInteger(input.durationDays) || input.durationDays <= 0)) {
    return { success: false, error: 'Invalid duration', errorCode: 'INVALID_INPUT' }
  }
  return withAdminAuth(async ({ user }) => {
    if (input.enabled && !(await checkFeature('license-key-issuance'))) {
      return { success: false, error: 'Issuing license keys requires a Pro license.', errorCode: 'FORBIDDEN' }
    }
    const admin = createAdminClient()
    const { data, error } = await admin
      .from('products')
      .update({
        issue_license_on_purchase: input.enabled,
        license_tier: input.tier?.trim() || null,
        license_duration_days: input.durationDays ?? null,
      })
      .eq('id', productId)
      .eq('seller_id', user.id)
      .select('id')
    if (error) {
      console.error('[setProductLicenseConfig]', error)
      return { success: false, error: 'Failed to save license config', errorCode: 'DATABASE_ERROR' }
    }
    if (!data || data.length === 0) {
      // No row matched id + seller_id — product missing or not owned by this seller.
      return { success: false, error: 'Product not found', errorCode: 'NOT_FOUND' }
    }
    return { success: true }
  })
}

/**
 * MANAGED custody: generate a fresh keypair and make it the signing key. The prior
 * key is retired in the same transaction and stays published at the JWKS URL, so
 * licenses it signed keep verifying. Returns the public key + kid only — never the private key.
 */
export async function generateSellerLicenseKey(): Promise<ActionResponse<{ kid: string; publicKeyPem: string }>> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  return withAdminAuth(async ({ user }) => {
    if (!(await checkFeature('license-key-issuance'))) {
      return { success: false, error: 'Generating a signing key requires a Pro license.', errorCode: 'FORBIDDEN' }
    }
    const admin = createAdminClient()
    try {
      const keypair = generateSellerKeypair()
      const { kid } = await storeSellerKey(admin, {
        sellerId: user.id,
        publicKeyPem: keypair.publicKeyPem,
        privateKeyPem: keypair.privateKeyPem,
        custody: 'managed',
      })
      revalidatePath('/[locale]/dashboard/settings', 'page')
      return { success: true, data: { kid, publicKeyPem: keypair.publicKeyPem } }
    } catch (error) {
      console.error('[generateSellerLicenseKey]', error)
      return { success: false, error: 'Failed to generate license key', errorCode: 'KEY_GENERATION_FAILED' }
    }
  })
}

/**
 * BYOK custody: validate + import a seller-supplied private key as the signing key
 * (the prior key is retired in the same transaction). Returns the kid only — never
 * echoes the private key back.
 */
export async function uploadSellerLicenseKey(
  privateKeyPem: string,
): Promise<ActionResponse<{ kid: string }>> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  if (!privateKeyPem || !privateKeyPem.trim()) {
    return { success: false, error: 'A private key is required', errorCode: 'INVALID_INPUT' }
  }
  if (privateKeyPem.length > 8192) {
    return { success: false, error: 'Private key is too large', errorCode: 'INVALID_INPUT' }
  }
  // Validate key format before touching the database.
  try {
    publicFromPrivate(privateKeyPem.trim())
  } catch {
    return { success: false, error: 'Invalid private key. Provide a PEM-encoded EC P-256 private key (PKCS8 PEM, starts with -----BEGIN PRIVATE KEY-----).' , errorCode: 'INVALID_KEY' }
  }
  return withAdminAuth(async ({ user }) => {
    if (!(await checkFeature('license-key-issuance'))) {
      return { success: false, error: 'Uploading a signing key requires a Pro license.', errorCode: 'FORBIDDEN' }
    }
    const admin = createAdminClient()
    try {
      const { kid } = await importSellerKey(admin, { sellerId: user.id, privateKeyPem: privateKeyPem.trim() })
      revalidatePath('/[locale]/dashboard/settings', 'page')
      return { success: true, data: { kid } }
    } catch (error) {
      if (error instanceof RevokedSigningKeyError) {
        return { success: false, error: 'This key was revoked and cannot be used again', errorCode: 'KEY_REVOKED' }
      }
      console.error('[uploadSellerLicenseKey]', error)
      return { success: false, error: 'Failed to save license key', errorCode: 'STORE_FAILED' }
    }
  })
}

/**
 * Returns the seller's active public key info (kid, public PEM, JWKS URL) or
 * `data: null` when no key has been configured. Never returns the private key.
 */
export async function getSellerLicenseInfo(): Promise<ActionResponse<SellerLicenseInfo | null>> {
  return withAdminAuth(async ({ user }) => {
    const admin = createAdminClient()
    try {
      const active = await loadActivePublicKeyInfo(admin, user.id)
      if (!active) return { success: true, data: null }
      const siteUrl = getCanonicalOriginOrNull() ?? ''
      return {
        success: true,
        data: {
          kid: active.kid,
          publicKeyPem: active.publicKeyPem,
          jwksUrl: `${siteUrl}/api/licenses/jwks?seller=${user.id}`,
        },
      }
    } catch (error) {
      console.error('[getSellerLicenseInfo]', error)
      return { success: false, error: 'Failed to load license info', errorCode: 'DATABASE_ERROR' }
    }
  })
}

export interface RetiredLicenseKey {
  kid: string
  createdAt: string
  revoked: boolean
  /** Licenses still signed with this key that are neither revoked nor expired. */
  validLicenses: number
  /** How many licenses got a new key so far; null while no new ones were asked for. */
  reissue: { done: number; total: number } | null
}

/** Signing keys the seller no longer signs with, revoked ones included. Needs no license: revoking them protects buyers. */
export async function getRetiredLicenseKeys(): Promise<ActionResponse<RetiredLicenseKey[]>> {
  return withAdminAuth(async ({ user }) => {
    const admin = createAdminClient()
    const { data, error } = await admin.from('seller_license_keys').select('kid, created_at, revoked_at, reissue_requested_at')
      .eq('seller_id', user.id).eq('is_active', false).order('created_at', { ascending: false })
    const now = new Date().toISOString()
    const counts = await Promise.all((data ?? []).map(key => Promise.all([
      admin.from('issued_licenses').select('id', { count: 'exact', head: true })
        .eq('original_seller_id', user.id).eq('kid', key.kid).is('revoked_at', null).or(`expires_at.is.null,expires_at.gt.${now}`),
      admin.from('license_reissues').select('id, issued_licenses!inner(id)', { count: 'exact', head: true })
        .eq('issued_licenses.original_seller_id', user.id).eq('previous_kid', key.kid),
    ])))
    const failed = error ?? counts.flat().find(result => result.error)?.error
    if (failed || !data) {
      console.error('[getRetiredLicenseKeys]', failed)
      return { success: false, error: 'Failed to load license keys', errorCode: 'DATABASE_ERROR' }
    }
    return { success: true, data: data.map((key, i) => {
      const [valid, done] = counts[i].map(result => result.count ?? 0)
      return { kid: key.kid, createdAt: key.created_at, revoked: key.revoked_at !== null, validLicenses: valid,
        reissue: key.reissue_requested_at ? { done, total: done + valid } : null }
    }) }
  })
}

/** New licenses for the holders of a key revoked without them. Allowed without a Pro license. */
export async function requestLicenseReissue(kid: string): Promise<ActionResponse> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  return withAdminAuth(async ({ user }) => {
    const { data, error } = await createAdminClient().rpc('request_license_reissue', { p_seller_id: user.id, p_kid: kid })
    if (error) {
      console.error('[requestLicenseReissue]', error)
      return { success: false, error: 'Failed to send new licenses', errorCode: 'DATABASE_ERROR' }
    }
    if (!data) return { success: false, error: 'No revoked key to send new licenses for', errorCode: 'NOT_FOUND' }
    revalidatePath('/[locale]/dashboard/settings', 'page')
    return { success: true }
  })
}

/**
 * Removes a retired key from the public key list for good, so licenses signed with it stop verifying.
 * The database refuses the key that signs now and writes the audit entry. Allowed without a Pro license.
 * `reissue`: the holders of its valid licenses get new ones (license-keys/reissue.ts).
 */
export async function revokeSellerLicenseKey(kid: string, reissue = false): Promise<ActionResponse<{ licenses: number }>> {
  if (isDemoMode()) return { success: false, error: DEMO_MODE_ERROR, errorCode: 'DEMO_MODE' }
  return withAdminAuth(async ({ user }) => {
    const { data, error } = await createAdminClient().rpc('revoke_seller_license_key', { p_seller_id: user.id, p_kid: kid, p_reissue: reissue === true })
    const result = data as { success: boolean; code?: string; licenses?: number } | null
    if (error || !result) {
      console.error('[revokeSellerLicenseKey]', error)
      return { success: false, error: 'Failed to revoke the key', errorCode: 'DATABASE_ERROR' }
    }
    if (!result.success) return { success: false, error: 'The key was not revoked', errorCode: result.code === 'ACTIVE' ? 'KEY_ACTIVE' : 'NOT_FOUND' }
    revalidatePath('/[locale]/dashboard/settings', 'page')
    return { success: true, data: { licenses: result.licenses ?? 0 } }
  })
}
