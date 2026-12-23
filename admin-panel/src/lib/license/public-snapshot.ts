/** Local public-render tier; refreshed independently of requests. @see instrumentation.ts */
import 'server-only';
import { hasFeature } from '@/lib/license/features';
import { parseFallbackKeys, verifyPlatformLicenseToken } from '@/lib/license/resolve';
import { createAdminClient } from '@/lib/supabase/admin';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import { parseLicenseClaims } from '@/lib/license-keys/format';
import { normalizeLicenseDomain } from '@/lib/license-keys/domain';
import { platformJwksUrl, refreshPlatformRevocation } from '@/lib/license/platform-revocation';
import bundled from '@/lib/license/platform-jwks.json';
import type { Feature, LicenseTier } from '@/lib/license/features';
import type { SellfPublicKey } from '@/lib/license-keys/sdk';

const JWKS_REFRESH_MS = 12 * 60 * 60 * 1000;
const UNKNOWN_KEY_RETRY_MS = 60 * 60 * 1000;

interface PublicLicenseState {
  tier: LicenseTier; until: number; keys: SellfPublicKey[];
  lastJwksAt?: number;
  timer?: ReturnType<typeof setInterval>; pending?: Promise<void>;
}
const shared = globalThis as typeof globalThis & { sellfPublicLicense?: PublicLicenseState };
const state = shared.sellfPublicLicense ??= { tier: 'free', until: 0, keys: [] };

export function getPublicLicenseTier(): LicenseTier {
  return Date.now() < state.until ? state.tier : 'free';
}
export function checkPublicFeature(feature: Feature): boolean {
  return hasFeature(getPublicLicenseTier(), feature);
}

/** `orders` are the genuine licenses whose revocation the issuer can be asked about. */
async function refreshTier(): Promise<{ unknownKey: boolean; orders: string[] }> {
  const orders: string[] = [];
  const readAt = Date.now();
  const unknown = () => { state.tier = 'free'; state.until = 0; };
  try {
    const domain = normalizeLicenseDomain(getCanonicalOriginOrNull());
    if (!domain) { unknown(); return { unknownKey: false, orders }; }
    const { data, error } = await createAdminClient().from('integrations_config').select('sellf_license').eq('id', 1).single();
    if (error || !data) return { unknownKey: false, orders };
    const keys = [...bundled.keys, ...parseFallbackKeys(), ...state.keys];
    let unknownKey = false;
    let best: { tier: LicenseTier; expiry: number | null } | undefined;
    for (const token of [data.sellf_license, process.env.SELLF_LICENSE_KEY]) {
      if (!token) continue;
      const claims = parseLicenseClaims(token);
      if (claims && !keys.some(key => key.kid === claims.kid)) unknownKey = true;
      const verified = await verifyPlatformLicenseToken(token, domain, { keys });
      if (claims && (verified.valid || verified.reason === 'revoked')) orders.push(claims.order);
      if (verified.valid) best ??= verified;
    }
    state.tier = best?.tier ?? 'free';
    state.until = Math.min(readAt + 60_000, best?.expiry == null ? Infinity : best.expiry * 1000);
    return { unknownKey, orders };
  } catch { return { unknownKey: false, orders }; }
}

async function refreshKeys(unknownKey: boolean): Promise<void> {
  const now = Date.now();
  const age = state.lastJwksAt === undefined ? Infinity : now - state.lastJwksAt;
  if (age < JWKS_REFRESH_MS && (!unknownKey || age < UNKNOWN_KEY_RETRY_MS)) return;
  state.lastJwksAt = now;
  try {
    const response = await fetch(platformJwksUrl(), {
      headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5_000), cache: 'no-store',
    });
    if (!response.ok) return;
    const body = await response.json() as { keys?: unknown };
    if (!Array.isArray(body.keys) || body.keys.length > 32) return;
    const keys = body.keys.filter((key): key is SellfPublicKey => !!key && typeof key === 'object' &&
      typeof key.kid === 'string' && key.alg === 'ES256' && typeof key.pem === 'string' && key.pem.length <= 8192);
    if (keys.length) { state.keys = keys; await refreshTier(); }
  } catch { /* Retain the last local key set during an issuer outage. */ }
}

async function refreshRevocations(orders: string[]): Promise<void> {
  const changed = await Promise.all(orders.map(order => refreshPlatformRevocation(order)));
  if (changed.includes(true)) await refreshTier();
}

/** Called by the background scheduler; public readers never call or await it. */
export function refreshPublicLicenseSnapshot(): Promise<void> {
  if (state.pending) return state.pending;
  state.pending = (async () => {
    const { unknownKey, orders } = await refreshTier();
    await Promise.all([refreshKeys(unknownKey), refreshRevocations(orders)]);
  })().finally(() => { state.pending = undefined; });
  return state.pending;
}

export function startPublicLicenseRefresh(): boolean {
  if (state.timer) return false;
  state.timer = setInterval(() => { void refreshPublicLicenseSnapshot(); }, 30_000);
  state.timer.unref();
  void refreshPublicLicenseSnapshot();
  return true;
}
export function stopPublicLicenseRefresh(): void {
  if (state.timer) clearInterval(state.timer);
  state.timer = undefined; state.tier = 'free'; state.until = 0; state.keys = []; state.pending = undefined; state.lastJwksAt = undefined;
}
