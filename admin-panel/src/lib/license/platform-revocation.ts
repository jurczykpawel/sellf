/**
 * The issuer's verdict on this shop's own license, kept in process memory. Requests only read it;
 * the background refresh (public-snapshot.ts) and saving a license ask the issuer.
 */
import { isOrderListed } from '@/lib/license-keys/revocation-list';

const DEFAULT_JWKS_URL = 'https://sellf.techskills.academy/api/licenses/jwks?seller=83789f79-bdd7-4918-af1f-e56325fa5070';
const FRESH_MS = 60 * 60 * 1000;

const shared = globalThis as typeof globalThis & { sellfPlatformRevocations?: Map<string, { revoked: boolean; at: number }> };
const verdicts = shared.sellfPlatformRevocations ??= new Map();

export function platformJwksUrl(): string {
  return process.env.SELLF_PLATFORM_JWKS_URL ?? DEFAULT_JWKS_URL;
}

export function isPlatformOrderRevoked(order: string): boolean {
  return verdicts.get(order)?.revoked === true;
}

/** True when the verdict changed. An unanswered or unreadable list keeps the last known one. */
export async function refreshPlatformRevocation(order: string, { force = false } = {}): Promise<boolean> {
  const known = verdicts.get(order);
  if (!force && known && Date.now() - known.at < FRESH_MS) return false;
  try {
    const list = new URL(platformJwksUrl());
    list.pathname = list.pathname.replace(/jwks$/, 'revoked');
    const revoked = await isOrderListed(list.toString(), order);
    verdicts.set(order, { revoked, at: Date.now() });
    return revoked !== (known?.revoked ?? false);
  } catch {
    return false;
  }
}
