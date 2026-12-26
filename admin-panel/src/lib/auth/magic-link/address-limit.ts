/**
 * Daily limit of sign-in mails per inbox and network, with a higher total per inbox (address variants
 * a provider delivers to one inbox share both; the total also ignores a `+tag` at any domain). Mails a visitor asks for count against the pair and
 * the total; the shop's own mails and deliveries from the retry queue count against the total.
 * @see src/lib/auth/magic-link/request.ts
 * @see src/lib/auth/magic-link/retry.ts
 */
import 'server-only';

import { canonicalizeEmailForBucket, withoutPlusTag } from '@/lib/security/email-canonical';
import { checkRateLimitForIdentifier } from '@/lib/rate-limiting';
import { checkIdentityRateLimit } from '@/lib/security/identity-rate-limit';

export const ADDRESS_MAIL_WINDOW_MINUTES = 1440;
export const ADDRESS_MAIL_LIMITS = { perNetwork: 5, total: 20 };

/** Counts one mail to `email`; false when the visitor's network or the inbox reached its daily maximum. */
export function allowMailToAddress(email: string, network?: string): Promise<boolean> {
  return checkIdentityRateLimit('magic_link_email', `email:${canonicalizeEmailForBucket(email)}`, network, ADDRESS_MAIL_LIMITS, ADDRESS_MAIL_WINDOW_MINUTES, `email:${withoutPlusTag(email)}`);
}

/** Mails about an order (bank transfer, participants) have their own daily total per inbox, apart from sign-in links. */
export function allowOrderMailToAddress(email: string): Promise<boolean> {
  return checkRateLimitForIdentifier('order_mail', ADDRESS_MAIL_LIMITS.total, ADDRESS_MAIL_WINDOW_MINUTES, `email:${withoutPlusTag(email)}`);
}

export function addressMailRetryAfterSeconds(): number {
  const window = ADDRESS_MAIL_WINDOW_MINUTES * 60;
  return process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
    ? window : window - Math.floor(Date.now() / 1000) % window;
}
