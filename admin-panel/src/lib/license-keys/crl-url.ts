/**
 * Revocation-list URL of one license, ready to call like jwksUrl: the list answers by bucket, and the
 * bucket of a license is the first 4 hex characters of SHA-256 of its `order` claim.
 *
 * @see src/app/api/licenses/revoked/route.ts @see docs/agents/features/license-keys.md
 */
import { createHash } from 'node:crypto';

export const CRL_PREFIX_LENGTH = 4;

export function licenseCrlUrl(origin: string, sellerId: string, order: string): string {
  const prefix = createHash('sha256').update(order, 'utf8').digest('hex').slice(0, CRL_PREFIX_LENGTH);
  return `${origin}/api/licenses/revoked?seller=${sellerId}&prefix=${prefix}`;
}
