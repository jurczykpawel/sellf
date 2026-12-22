/**
 * A purchase with an issued license gets its sign-in link inside the license mail, so the separate
 * post-payment link is left out (one mail, not two). This module is the one place that marks that
 * purchase context and the one place that takes the mark off again, whatever path delivers the link:
 * the immediate send, the retry queue or the license mail itself (E3-B1).
 * The buyer's explicit "Resend login link" overrides it, also after the queue parked the resend.
 * @see src/lib/auth/magic-link/request.ts
 * @see src/lib/auth/magic-link/retry.ts
 */
import type { SupabaseClient } from '@supabase/supabase-js';

type MailData = Record<string, string | Record<string, string>>;

const LICENSE_MAIL_MANAGED = 'license_mail_managed';
/** Carried by a parked resend so the retry worker keeps the buyer's request across re-read purchase context. */
const RESEND_INTENT = 'link_resend';

/**
 * Purchase context flag for orders whose license mail carries the link: `{ license_mail_managed }`
 * when a license was issued to `email` for one of `orderIds`, otherwise `{}`. Throws when unreadable.
 */
export async function licenseMailContext(db: SupabaseClient, email: string, orderIds: string[]): Promise<Record<string, string>> {
  const licenses = await db.from('issued_licenses').select('id').eq('email', email).in('order_id', orderIds).limit(1);
  if (licenses.error) throw new Error('License mail state unavailable');
  return licenses.data?.length ? { [LICENSE_MAIL_MANAGED]: 'true' } : {};
}

/** Marks parked mail data as the buyer's explicit resend. */
export function withResendIntent<T extends MailData>(data: T | undefined): MailData {
  return { ...data, [RESEND_INTENT]: 'true' };
}

/**
 * Splits mail data into what the mail renders (both internal marks removed) and whether the link is
 * left to the license mail: the purchase is license-managed and the buyer did not ask for it again.
 */
export function separateLicenseLink<T extends MailData>(data: T | undefined, resend = false): { data: T; leftToLicenseMail: boolean } {
  const { [LICENSE_MAIL_MANAGED]: managed, [RESEND_INTENT]: parkedResend, ...rest } = (data ?? {}) as MailData;
  return { data: rest as T, leftToLicenseMail: managed === 'true' && !resend && parkedResend !== 'true' };
}

/** Whether parked mail data carries the buyer's explicit resend. */
export function hasResendIntent(data: MailData | undefined): boolean {
  return data?.[RESEND_INTENT] === 'true';
}
