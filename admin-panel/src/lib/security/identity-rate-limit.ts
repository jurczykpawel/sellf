/**
 * Limit on one identity (address, NIP): first the identity + network pair, then a higher total for
 * the identity, so one network cannot use up the allowance. A request the pair refuses leaves the
 * total untouched.
 */
import 'server-only';

import { createHash } from 'node:crypto';
import { checkRateLimitForIdentifier } from '@/lib/rate-limiting';

export async function checkIdentityRateLimit(
  actionType: string,
  identity: string,
  /** The visitor's `getRateLimitIdentifier()`; undefined when no visitor asked: only the total counts. */
  network: string | undefined,
  limits: { perNetwork: number; total: number },
  windowMinutes: number,
  /** Where the total is wider than the pair: several identities share it. */
  totalIdentity: string = identity,
): Promise<boolean> {
  if (network) {
    const pair = createHash('sha256').update(`${identity}|${network}`).digest('hex');
    if (!await checkRateLimitForIdentifier(`${actionType}_ip`, limits.perNetwork, windowMinutes, pair)) return false;
  }
  return checkRateLimitForIdentifier(actionType, limits.total, windowMinutes, totalIdentity);
}
