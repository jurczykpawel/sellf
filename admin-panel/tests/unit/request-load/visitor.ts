/** A visitor with an own address against the real rate limiter. REQUIRES: Supabase running locally. */
import { randomInt } from 'node:crypto';
import { createPlatformClient } from '@/lib/supabase/admin';

export const visitor = { ip: '' };
export function newVisitor() {
  process.env.RATE_LIMIT_TEST_MODE = 'true';
  process.env.TRUSTED_PROXY = 'true';
  visitor.ip = `198.51.${randomInt(256)}.${randomInt(256)}`;
}
/** Start of a fresh window: forget what this visitor used. */
export async function forgetUsage(identifier = `ip:${visitor.ip}`) {
  const { error } = await createPlatformClient().from('application_rate_limits').delete().eq('identifier', identifier);
  if (error) throw new Error(error.message);
}
/** Windows are aligned to the minute, so a long burst must not straddle one. */
export async function awayFromMinuteEnd(needed = 25) {
  const left = 60 - (Date.now() / 1000) % 60;
  if (left < needed) await new Promise(resolve => setTimeout(resolve, (left + 0.5) * 1000));
}
