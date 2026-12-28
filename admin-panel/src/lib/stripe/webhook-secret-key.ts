import 'server-only';

import Stripe from 'stripe';
import { STRIPE_API_VERSION } from '@/lib/constants';
import { webhookSecretMatchesEnvKey } from '@/lib/stripe/webhook-registration';
import { createAdminClient } from '@/lib/supabase/admin';

const RECHECK_MS = 60_000;
const asked = new Map<string, { at: number; found: Promise<boolean> }>();

type SentinelRow = { id: string; encryption_iv: string; key_prefix: string; key_last_4: string; webhook_endpoint_id: string | null };

/**
 * Whether a row's webhook secret applies to the env key in use. After a key change on the same
 * account the new key finds the registered endpoint; the row then takes that key's name. Anything
 * else is remembered for a minute, so incoming requests do not call Stripe each time.
 */
export async function webhookSecretUsable(row: SentinelRow, envKey = process.env.STRIPE_SECRET_KEY): Promise<boolean> {
  if (webhookSecretMatchesEnvKey(row, envKey)) return true;
  const endpoint = row.webhook_endpoint_id;
  if (!envKey || !endpoint) return false;
  const cacheKey = `${envKey}:${endpoint}:${row.id}`;
  const earlier = asked.get(cacheKey);
  if (earlier && Date.now() - earlier.at < RECHECK_MS) return earlier.found;
  const found = (async () => {
    try {
      await new Stripe(envKey, { apiVersion: STRIPE_API_VERSION, timeout: 5_000 }).webhookEndpoints.retrieve(endpoint);
    } catch {
      return false;
    }
    await createAdminClient().from('stripe_configurations')
      .update({ key_prefix: envKey.slice(0, 8), key_last_4: envKey.slice(-4) })
      .eq('id', row.id).eq('key_prefix', row.key_prefix).eq('key_last_4', row.key_last_4);
    return true;
  })();
  asked.set(cacheKey, { at: Date.now(), found });
  return found;
}
