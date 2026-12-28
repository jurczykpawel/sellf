/**
 * Where the keys and product names of the shop's own Sellf license come from. A production build
 * trusts the key file shipped with the release and the publisher's address. The SELLF_* overrides
 * are read in development and tests only.
 */
import type { SellfPublicKey } from '@/lib/license-keys/sdk';

import bundled from './platform-jwks.json';

const DEFAULT_JWKS_URL = 'https://sellf.techskills.academy/api/licenses/jwks?seller=83789f79-bdd7-4918-af1f-e56325fa5070';
const DEFAULT_LICENSE_PRODUCTS = 'sellf-registered,sellf-pro,sellf-business';

function override(name: 'SELLF_PLATFORM_JWKS_URL' | 'SELLF_JWKS_FALLBACK' | 'SELLF_LICENSE_PRODUCTS'): string | undefined {
  return process.env.NODE_ENV === 'production' ? undefined : process.env[name];
}

export function platformJwksUrl(): string {
  return override('SELLF_PLATFORM_JWKS_URL') ?? DEFAULT_JWKS_URL;
}

export function allowedLicenseProducts(): ReadonlySet<string> {
  const configured = override('SELLF_LICENSE_PRODUCTS') ?? DEFAULT_LICENSE_PRODUCTS;
  return new Set(configured.split(',').map((value) => value.trim()).filter(Boolean));
}

/** Keys usable without network: the release file, plus SELLF_JWKS_FALLBACK outside production. */
export function offlinePlatformKeys(): SellfPublicKey[] {
  return [...bundled.keys, ...parseKeys(override('SELLF_JWKS_FALLBACK'))];
}

export function isPublicKey(value: unknown): value is SellfPublicKey {
  if (!value || typeof value !== 'object') return false;
  const key = value as Record<string, unknown>;
  return typeof key.kid === 'string' && key.alg === 'ES256' && typeof key.pem === 'string';
}

function parseKeys(raw: string | undefined): SellfPublicKey[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    const values = Array.isArray(parsed) ? parsed : (parsed as { keys?: unknown } | null)?.keys;
    return Array.isArray(values) ? values.filter(isPublicKey) : [];
  } catch {
    return [];
  }
}
