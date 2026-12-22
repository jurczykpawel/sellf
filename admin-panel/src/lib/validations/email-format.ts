/**
 * Shared email format check for every public-facing endpoint that only
 * needs a cheap syntax sanity check (not full RFC validation — that's
 * `DisposableEmailService` / Zod's `.email()` elsewhere).
 *
 * The regex itself is fine, but running it on an unbounded string lets a
 * caller pay a growing amount of server CPU per request just by sending a
 * longer input. RFC 5321 caps a mailbox at 254 characters, so anything
 * longer is rejected before it ever reaches the regex.
 */

// Unquoted RFC 5322 local part (dot-separated atoms, so no leading, trailing or
// doubled dot) and dot-separated ASCII domain labels: the shape Stripe accepts as
// a customer email, so a checkout never fails there with 500 on an address like
// `<script>@x.pl` that passed here (E1-B4). The atom class excludes the dot, so
// every dot has one place to match and the check stays linear (no ReDoS).
const EMAIL_REGEX = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
export const MAX_EMAIL_LENGTH = 254;

export function isValidEmailFormat(email: string, maxLength = MAX_EMAIL_LENGTH): boolean {
  if (typeof email !== 'string' || email.length === 0 || email.length > maxLength) {
    return false;
  }
  return EMAIL_REGEX.test(email);
}

/** Why an address fails the format check, or null when it passes. */
export function emailFormatProblem(email: string): 'EMAIL_TOO_LONG' | 'INVALID_EMAIL_FORMAT' | null {
  if (typeof email === 'string' && email.length > MAX_EMAIL_LENGTH) return 'EMAIL_TOO_LONG';
  return isValidEmailFormat(email) ? null : 'INVALID_EMAIL_FORMAT';
}
