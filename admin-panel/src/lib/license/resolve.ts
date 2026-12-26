import { normalizeLicenseDomain } from '@/lib/license-keys/domain';
import { domainMatches } from '@/lib/license-keys/domain-match';
import { parseLicenseClaims } from '@/lib/license-keys/format';
import { verifySellfLicense, type SellfPublicKey } from '@/lib/license-keys/sdk';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';

import { hasFeature, type Feature, type LicenseTier } from './features';
import { allowedLicenseProducts, isPublicKey, offlinePlatformKeys, platformJwksUrl } from './key-source';
import { isPlatformOrderRevoked } from './platform-revocation';

const JWKS_TTL_MS = 5 * 60 * 1000;
const JWKS_FALLBACK_TTL_MS = 60 * 1000;

let cachedKeys: { keys: SellfPublicKey[]; expiresAt: number } | null = null;

export interface LicenseResolveOptions {
  dataClient?: { from: (table: string) => any };
  keys?: SellfPublicKey[];
  now?: Date;
  allowedProducts?: ReadonlySet<string>;
}

export type PlatformLicenseVerification =
  | {
      valid: true;
      tier: Exclude<LicenseTier, 'free'>;
      domain: string;
      expiry: number | null;
    }
  | {
      valid: false;
      reason: 'malformed' | 'signature' | 'expired' | 'domain' | 'product' | 'tier' | 'keys' | 'revoked';
      tier: null;
      domain: string | null;
      expiry: number | null;
    };

function normalizeTier(value: unknown): Exclude<LicenseTier, 'free'> | null {
  return value === 'registered' || value === 'pro' || value === 'business' ? value : null;
}

async function loadPlatformKeys(): Promise<SellfPublicKey[]> {
  const now = Date.now();
  if (cachedKeys && cachedKeys.expiresAt > now) return cachedKeys.keys;

  const offline = offlinePlatformKeys();
  const cacheOffline = () => {
    cachedKeys = { keys: offline, expiresAt: now + JWKS_FALLBACK_TTL_MS };
    return offline;
  };
  try {
    const response = await fetch(platformJwksUrl(), {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return cacheOffline();
    const body = await response.json() as { keys?: unknown };
    if (!Array.isArray(body.keys)) return cacheOffline();
    const remote = body.keys.filter(isPublicKey);
    if (remote.length === 0) return cacheOffline();
    cachedKeys = { keys: [...offline, ...remote], expiresAt: now + JWKS_TTL_MS };
    return cachedKeys.keys;
  } catch {
    return cacheOffline();
  }
}

export async function verifyPlatformLicenseToken(
  token: string,
  platformDomain: string,
  options: Pick<LicenseResolveOptions, 'keys' | 'now' | 'allowedProducts'> = {},
): Promise<PlatformLicenseVerification> {
  const parsed = parseLicenseClaims(token);
  if (!parsed) return { valid: false, reason: 'malformed', tier: null, domain: null, expiry: null };

  const domain = normalizeLicenseDomain(parsed.domain) ?? null;
  const expiry = parsed.exp;
  const keys = options.keys ?? await loadPlatformKeys();
  if (keys.length === 0) {
    return { valid: false, reason: 'keys', tier: null, domain: null, expiry: null };
  }

  const verified = verifySellfLicense(token, { keys, now: options.now });
  if (!verified.valid) {
    const claimsAreTrusted = verified.reason === 'expired';
    return {
      valid: false,
      reason: verified.reason,
      tier: null,
      domain: claimsAreTrusted ? domain : null,
      expiry: claimsAreTrusted ? expiry : null,
    };
  }

  const allowedProducts = options.allowedProducts ?? allowedLicenseProducts();
  if (!allowedProducts.has(verified.claims.product)) {
    return { valid: false, reason: 'product', tier: null, domain, expiry };
  }
  const tier = normalizeTier(verified.claims.tier);
  if (!tier) return { valid: false, reason: 'tier', tier: null, domain, expiry };
  if (!domain || !domainMatches(domain, platformDomain)) {
    return { valid: false, reason: 'domain', tier: null, domain, expiry };
  }
  if (isPlatformOrderRevoked(verified.claims.order)) {
    return { valid: false, reason: 'revoked', tier: null, domain, expiry };
  }
  return { valid: true, tier, domain, expiry };
}

function getPlatformDomain(): string | null {
  return normalizeLicenseDomain(getCanonicalOriginOrNull()) ?? null;
}

async function tierForToken(
  token: string | null | undefined,
  platformDomain: string | null,
  options: LicenseResolveOptions,
): Promise<LicenseTier> {
  if (!token || !platformDomain) return 'free';
  const result = await verifyPlatformLicenseToken(token, platformDomain, options);
  return result.valid ? result.tier : 'free';
}

async function readDbToken(client?: { from: (table: string) => any }): Promise<string | null> {
  try {
    const dbClient = client ?? createAdminClient();
    const { data } = await dbClient
      .from('integrations_config')
      .select('sellf_license')
      .eq('id', 1)
      .single();
    return (data as { sellf_license: string | null } | null)?.sellf_license ?? null;
  } catch {
    return null;
  }
}

export async function resolveCurrentTier(options: LicenseResolveOptions = {}): Promise<LicenseTier> {
  // DEMO_MODE / E2E_MODE unlock all features as a NON-PRODUCTION test/dev seam only.
  // In a production build (the release tarball + Docker image both build with
  // NODE_ENV=production) these flags are IGNORED, so a self-hoster cannot flip one env
  // var to get business for free — every real install must present a signed token.
  // The public demo runs a production build and is licensed by its own signed token.
  if (process.env.NODE_ENV !== 'production' && (process.env.DEMO_MODE === 'true' || process.env.E2E_MODE === 'true')) {
    return 'business';
  }

  const platformDomain = getPlatformDomain();
  if (!platformDomain) return 'free';

  const dbTier = await tierForToken(await readDbToken(options.dataClient), platformDomain, options);
  if (dbTier !== 'free') return dbTier;

  return tierForToken(process.env.SELLF_LICENSE_KEY, platformDomain, options);
}

export async function checkFeature(
  feature: Feature,
  options?: LicenseResolveOptions,
): Promise<boolean> {
  return hasFeature(await resolveCurrentTier(options), feature);
}
