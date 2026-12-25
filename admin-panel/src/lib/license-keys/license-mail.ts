/** Auth mail that hands a buyer their license key (free claim and paid order). @see services/free-access-events.ts, services/fulfill-paid-order.ts */
import { createHash } from 'node:crypto';
import { isDemoMode } from '@/lib/demo-guard';
import { parseLicenseClaims } from '@/lib/license-keys/format';
import { formatTransferDeadline } from '@/lib/orders/transfer-format';
import { sendTrustedMagicLink } from '@/lib/auth/magic-link/request';
import { separateLicenseLink } from '@/lib/auth/magic-link/license-link';
import { ADDRESS_LIMIT_CODE, deferForAddressLimit } from '@/lib/auth/magic-link/retry';
import { buildLoginMagicLinkRedirect, buildPostCheckoutMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';
import { getSellfBaseUrl } from '@/lib/embed/checkout-embed';
import { localizedFromConfig } from '@/lib/products/localized-metadata';
import { localizedProductName } from '@/lib/products/localized-read';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * `landing`: where the mail's sign-in link leads. `product` (default) suits a license that comes with
 * product access; `account` suits a license issued on its own, whose buyer has no access to open.
 */
interface LicenseMailInput { userId: string | null; email: string; productSlug: string; landing?: 'product' | 'account'; productName: string; token: string; keys?: Record<string, string>; mailData?: Record<string, string>; locale?: 'pl' | 'en'; renewed?: boolean; replaced?: boolean; added?: boolean; order?: string }

export function licenseMailKey(email: string, order: string): string {
  return createHash('sha256').update(JSON.stringify([email.trim().toLowerCase(), order])).digest('hex');
}

/**
 * One mail per order. A free bundle's component keys carry their own numbers, so it is told apart by keys
 * added to it (once per set) and by replacements of revoked ones (numbered `access_…`).
 */
function orderMailIdentity(input: LicenseMailInput, order: string): string {
  const keys = Object.values(input.keys ?? { key: input.token }).flatMap(token => parseLicenseClaims(token) ?? []);
  if (input.added) return `${order}+${keys.map(key => `${key.product}@${key.order}`).sort().join()}`;
  // An order given again (`access_…`) is a new identity by itself.
  const replacements = order.startsWith('access_') ? [] : keys.map(key => key.order).filter(id => id.startsWith('access_'));
  return [order, ...replacements.sort()].join('+');
}

/**
 * Validity line of the key mail, read from the signed tokens themselves so every path (purchase,
 * manual license, access grant) states it. Several keys share the line only when they end together.
 */
function licenseExpiryMailData(input: LicenseMailInput, locale: 'pl' | 'en'): Record<string, string> {
  const ends = new Set((input.keys ? Object.values(input.keys) : [input.token]).map(token => parseLicenseClaims(token)?.exp ?? null));
  const [exp] = ends;
  if (ends.size !== 1 || !exp) return {};
  const iso = new Date(exp * 1000).toISOString();
  return { license_expires_at: iso, license_expires_text: formatTransferDeadline(iso, locale) };
}

/**
 * `pending`: the mail is parked in auth_mail_retries and the retry worker delivers it (e.g. after the auth mail limit).
 * `skipped`: buyer emails are off, so the mail is left to the webhook channel.
 */
export type LicenseMailDelivery = 'sent' | 'skipped' | 'pending' | 'failed';

/** Never throws: the grant and the lead webhook must not depend on mail delivery. */
export async function sendLicenseMail(db: SupabaseClient, input: LicenseMailInput): Promise<LicenseMailDelivery> {
  if (isDemoMode()) return 'failed';
  let retryId: string | undefined;
  try {
    const account = input.locale || !input.userId ? null : (await db.auth.admin.getUserById(input.userId)).data;
    const locale: 'pl' | 'en' = input.locale ?? (account?.user?.user_metadata?.locale === 'pl' ? 'pl' : 'en');
    const productName = input.keys ? input.productName : await localizedProductName(db, input.productSlug, locale, input.productName);
    const data: Record<string, string | Record<string, string>> = { ...separateLicenseLink(input.mailData).data, ...licenseExpiryMailData(input, locale), locale, purchase_product: productName, license_key: input.token, ...(input.keys ? { license_keys: input.keys } : {}), ...(input.replaced ? { license_replaced: 'true' } : {}) };
    delete data.purchase_mail_pending;
    // A key re-signed under the same order with a new end is mailed once per end, not once per order.
    const claims = parseLicenseClaims(input.token);
    // A key that replaces a revoked one is mailed once per license and signing key: licenses of one order share its id.
    const identity = input.replaced && claims ? `${claims.order}@${claims.product}@${claims.kid}`
      : input.renewed && claims ? `${claims.order}@${claims.exp ?? 'none'}`
      : claims ? orderMailIdentity(input, input.order ?? claims.order)
      : input.token;
    const mailKey = licenseMailKey(input.email, identity);
    const redirect = new URL(input.landing === 'account'
      ? buildLoginMagicLinkRedirect(getSellfBaseUrl(), undefined, locale)
      : buildPostCheckoutMagicLinkRedirect({ origin: getSellfBaseUrl(), productSlug: input.productSlug, locale, sessionId: undefined, paymentIntentId: undefined }));
    redirect.searchParams.set('mail_id', mailKey);
    const claimed = await db.rpc('claim_license_mail', { p_key: mailKey, p_email: input.email, p_redirect_to: redirect.toString(), p_data: data });
    if (claimed.error) throw new Error('Mail registration unavailable');
    if (!claimed.data) {
      const pending = await db.from('auth_mail_retries').select('id,given_up_at').eq('license_mail_key', mailKey).maybeSingle();
      if (pending.error) return 'failed';
      if (!pending.data) return 'sent';
      if (!pending.data.given_up_at) return 'pending';
      // A repeated grant resumes a mail the worker gave up on: fresh attempts, due on its next tick.
      const resumed = await db.from('auth_mail_retries').update({ given_up_at: null, attempts: 0, next_attempt_at: new Date().toISOString() })
        .eq('id', pending.data.id).not('given_up_at', 'is', null).select('id');
      return resumed.error || !resumed.data?.length ? 'failed' : 'pending';
    }
    retryId = claimed.data;
    const result = await sendTrustedMagicLink({ transactionalOnly: true,
      email: input.email,
      redirectTo: redirect.toString(),
      data,
      retry: 'license',
    });
    const finished = await db.rpc('finish_license_mail', { p_retry_id: retryId, p_completed: result.ok, p_error: result.ok ? null : result.code });
    if (finished.error) console.error('[license-mail] Delivery state awaiting recovery');
    else if (!result.ok && result.code === 'address_rate_limited' && !await deferForAddressLimit(db, claimed.data)) {
      console.error('[license-mail] Address limit wait not saved; the worker reschedules it');
    }
    if (!result.ok) console.error('[license-mail] Delivery failed:', result.code, result.queued ? '(queued for retry)' : '');
    if (finished.error) return 'failed';
    return result.ok ? (result.skipped ? 'skipped' : 'sent') : 'pending';
  } catch {
    console.error('[license-mail] Delivery failed');
    // A claimed mail keeps its queue row, so the retry worker still delivers it.
    return retryId ? 'pending' : 'failed';
  }
}

/**
 * Why and until when a key mail waits in the queue: the inbox's daily limit (due when it resets) or a
 * refused delivery (due at the next retry). Null when the mail is not waiting.
 */
export async function pendingLicenseMail(db: SupabaseClient, email: string, token: string): Promise<{ retryAt: string; reason: 'address_limit' | 'delivery_retry' } | null> {
  const key = licenseMailKey(email, parseLicenseClaims(token)?.order ?? token);
  const { data, error } = await db.from('auth_mail_retries').select('next_attempt_at,last_error').eq('license_mail_key', key).is('given_up_at', null).maybeSingle();
  if (error || !data) return null;
  return { retryAt: data.next_attempt_at, reason: data.last_error === ADDRESS_LIMIT_CODE ? 'address_limit' : 'delivery_retry' };
}

/** Deliver all licenses of an order together, with one sign-in link. */
export async function mailOrderLicenses(db: SupabaseClient, input: { email: string; userId: string | null; locale?: 'pl' | 'en'; licenses: { productId: string; token: string }[]; mailData?: Record<string, string>; added?: boolean; order?: string }): Promise<LicenseMailDelivery | undefined> {
  if (!input.licenses.length) return;
  try {
    const { data: rows, error } = await db.from('products').select('id,slug,name,content_config').in('id', [...new Set(input.licenses.map(l => l.productId))]);
    if (error || !rows?.length) throw new Error('Order products unavailable');
    const products = rows.map((p: { id: string; slug: string; name: string; content_config?: unknown }) => ({ ...p,
      name: (input.locale && localizedFromConfig(p.content_config, input.locale).name) || p.name }));
    const byId = new Map(products.map(p => [p.id, p]));
    const keys: Record<string, string> = {};
    for (const license of input.licenses) {
      const product = byId.get(license.productId);
      if (!product) throw new Error('Order product unavailable');
      keys[`${product.name} (${product.slug})`] = license.token;
    }
    const first = byId.get(input.licenses[0].productId)!;
    return await sendLicenseMail(db, { userId: input.userId, email: input.email, productSlug: first.slug,
      productName: products.map(p => p.name).join(', ').slice(0, 500), mailData: input.mailData, token: input.licenses[0].token,
      ...(input.licenses.length > 1 ? { keys } : {}), ...(input.added ? { added: true } : {}), ...(input.order ? { order: input.order } : {}), ...(input.locale ? { locale: input.locale } : {}) });
  } catch {
    console.error('[license-mail] Order license mail failed');
    return 'failed';
  }
}
