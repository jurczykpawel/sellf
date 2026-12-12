/**
 * Short form of a webhook signing secret shown on every read (`whsec_…a1b2`).
 * The full value is returned only by endpoint creation and secret rotation.
 * @see ./signing-secret.ts (maskedWebhookSecret)
 */

/** Characters after the prefix needed before the last four are shown at all. */
const MIN_REVEAL_LENGTH = 16;
const VISIBLE_SUFFIX = 4;

export function maskWebhookSecret(secret: string | null | undefined): string {
  if (!secret) return '';
  const prefix = secret.match(/^[a-z]+_/i)?.[0] ?? '';
  const body = secret.slice(prefix.length);
  const suffix = body.length >= MIN_REVEAL_LENGTH ? body.slice(-VISIBLE_SUFFIX) : '';
  return `${prefix}…${suffix}`;
}
