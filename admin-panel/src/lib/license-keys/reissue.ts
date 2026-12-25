/**
 * New tokens for the licenses of a revoked signing key, when the seller asked to send them: signed in the
 * background with the current key, the same claims otherwise. Needs no Pro license: these are sold licenses.
 * @see docs/agents/features/license-keys.md
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { parseLicenseClaims, signLicense } from '@/lib/license-keys/format';
import { loadActiveSellerKey } from '@/lib/license-keys/keys';
import { sendLicenseMail } from '@/lib/license-keys/license-mail';
import { createAdminClient } from '@/lib/supabase/admin';

const BATCH = 25;

export const licenseTokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

interface CycleResult { processed: number; errors: number }

/** Signs one batch. The database saves a token only over the one read here, so parallel runs change a license once. */
async function signDueLicenses(db: ReturnType<typeof createAdminClient>, result: CycleResult): Promise<void> {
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
      result.processed++;
    } catch {
      result.errors++;
      console.error('[license-reissue] License waits for the next run:', license.id);
    }
  }
}

/**
 * Mails the current key of every license signed again that the mail channel has not taken over yet. A mail
 * queued for later or left to the webhook (buyer emails off) counts as taken over.
 * The pace is the mailer's: one queued mail ends the run, and while a license mail waits for the sending limit
 * no new one starts, so a large shop neither wears out the retries nor crowds out sign-in links.
 */
async function mailNewKeys(db: ReturnType<typeof createAdminClient>, result: CycleResult): Promise<void> {
  const waiting = await db.from('auth_mail_retries').select('id').eq('kind', 'license').eq('last_error', 'rate_limited')
    .is('given_up_at', null).limit(1);
  if (waiting.error) throw new Error('Mail queue unavailable');
  if (waiting.data.length) return;
  const { data, error } = await db.from('license_reissues')
    .select('id, issued_licenses!inner(email, user_id, license_key, customer_locale, access_grant_id, issuance_source, product_name, products(slug, name))')
    .is('mailed_at', null).is('issued_licenses.revoked_at', null)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`, { referencedTable: 'issued_licenses' })
    .order('created_at').limit(BATCH);
  if (error) throw new Error('New license mails unavailable');
  for (const { id, issued_licenses: license } of data) {
    let queued = false;
    if (license.email) {
      const slug = license.products?.slug ?? parseLicenseClaims(license.license_key)?.product ?? '';
      const locale = license.customer_locale;
      const delivery = await sendLicenseMail(db, {
        userId: license.user_id, email: license.email, token: license.license_key, productSlug: slug, replaced: true,
        productName: (license.products?.name ?? license.product_name ?? slug).slice(0, 500),
        // A license issued on its own has no product page to open.
        landing: license.products && (license.access_grant_id || license.issuance_source === 'purchase') ? 'product' : 'account',
        ...(locale === 'pl' || locale === 'en' ? { locale } : {}),
      });
      if (delivery === 'failed') { result.errors++; continue; }
      queued = delivery === 'pending';
    }
    const saved = await db.from('license_reissues').update({ mailed_at: new Date().toISOString() }).eq('id', id);
    if (saved.error) console.error('[license-reissue] Mail state not saved:', id);
    if (queued) break;
  }
}

/** One cycle; never throws. `processed` counts licenses signed again. */
export async function runLicenseReissue(db = createAdminClient()): Promise<CycleResult> {
  const result = { processed: 0, errors: 0 };
  try {
    await signDueLicenses(db, result);
    await mailNewKeys(db, result);
  } catch {
    result.errors++;
    console.error('[license-reissue] Cycle unavailable');
  }
  return result;
}

let timer: ReturnType<typeof setInterval> | undefined;
let running = false;

/** In-process worker (production only), like the mail retries; `/api/cron?job=license-reissue` is the external entry point. */
export function startLicenseReissue(): void {
  if (timer || process.env.E2E_MODE === 'true' || process.env.NODE_ENV !== 'production' || process.env.NEXT_PHASE === 'phase-production-build') return;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    void runLicenseReissue().finally(() => { running = false; });
  }, 60_000);
  timer.unref();
}
