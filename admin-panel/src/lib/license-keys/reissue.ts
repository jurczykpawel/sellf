/**
 * New tokens for the licenses of a revoked signing key, when the seller asked to send them: signed in the
 * background with the current key, the same claims otherwise. Needs no Pro license: these are sold licenses.
 * @see docs/agents/features/license-keys.md
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { parseLicenseClaims, signLicense } from '@/lib/license-keys/format';
import { loadActiveSellerKey } from '@/lib/license-keys/keys';
import { createAdminClient } from '@/lib/supabase/admin';

const BATCH = 25;

export const licenseTokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Signs one batch. The database saves a token only over the one read here, so parallel runs change a license once. */
async function signDueLicenses(db: ReturnType<typeof createAdminClient>): Promise<void> {
  const { data, error } = await db.rpc('licenses_due_reissue', { p_limit: BATCH });
  if (error) throw new Error('Licenses due unavailable');
  const keys = new Map<string, Awaited<ReturnType<typeof loadActiveSellerKey>>>();
  for (const license of data) {
    try {
      const claims = parseLicenseClaims(license.license_key);
      if (!claims) throw new Error('License unreadable');
      if (!keys.has(license.original_seller_id)) keys.set(license.original_seller_id, await loadActiveSellerKey(db, license.original_seller_id));
      const key = keys.get(license.original_seller_id);
      if (!key) continue;
      const saved = await db.rpc('reissue_license', {
        p_license_id: license.id, p_previous_token: license.license_key, p_kid: key.kid,
        p_license_key: signLicense({ ...claims, kid: key.kid }, key.privateKeyPem),
        p_token_sha256: licenseTokenHash(license.license_key),
      });
      if (saved.error) throw new Error('License not saved');
    } catch {
      console.error('[license-reissue] License waits for the next run:', license.id);
    }
  }
}

/** One cycle; never throws. */
export async function runLicenseReissue(db = createAdminClient()): Promise<void> {
  try {
    await signDueLicenses(db);
  } catch {
    console.error('[license-reissue] Cycle unavailable');
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
let running = false;

/** In-process worker (production only), like the mail retries. */
export function startLicenseReissue(): void {
  if (timer || process.env.E2E_MODE === 'true' || process.env.NODE_ENV !== 'production' || process.env.NEXT_PHASE === 'phase-production-build') return;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    void runLicenseReissue().finally(() => { running = false; });
  }, 60_000);
  timer.unref();
}
