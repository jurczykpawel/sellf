/**
 * Canonicalize an email address for rate-limit bucket keys.
 *
 * Trim + lowercase, then fold only the variants a known provider delivers to one
 * inbox: its alias domains become one; Gmail ignores dots and a `+tag` in the local
 * part; the other listed providers document `+tag` subaddressing. Any other domain keeps its full
 * local part — its mail server may treat `sales+uk@` and `sales+pl@` as separate
 * mailboxes.
 *
 * The result MUST NOT be used as a contact address — only as a stable
 * identity key for enumeration-resistant rate limiting.
 */
/** Domains a provider delivers to the same mailbox as the one they map to. */
const DOMAIN_ALIASES: Record<string, string> = {
  'googlemail.com': 'gmail.com',
  'protonmail.com': 'proton.me', 'protonmail.ch': 'proton.me', 'pm.me': 'proton.me',
  'me.com': 'icloud.com', 'mac.com': 'icloud.com',
};

/** Providers with documented `+tag` subaddressing (one inbox per local part before `+`). */
const PLUS_ALIAS_DOMAINS = new Set([
  'gmail.com', 'icloud.com', 'proton.me',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'fastmail.com', 'fastmail.fm',
]);

export function canonicalizeEmailForBucket(email: string): string {
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf('@');
  if (at < 1) return normalized;

  let local = normalized.slice(0, at);
  const written = normalized.slice(at + 1);
  const domain = DOMAIN_ALIASES[written] ?? written;

  if (PLUS_ALIAS_DOMAINS.has(domain)) {
    const plus = local.indexOf('+');
    if (plus > 0) local = local.slice(0, plus);
  }
  if (domain === 'gmail.com') local = local.replace(/\./g, '');

  return `${local}@${domain}`;
}

/** The address without any `+tag`, for a total shared by the tagged addresses of every domain. */
export function withoutPlusTag(email: string): string {
  return canonicalizeEmailForBucket(email).replace(/(?<=.)\+[^@]*(?=@[^@]*$)/, '');
}
