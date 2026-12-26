import 'server-only';
import { createHash } from 'node:crypto';
import { createCurrencyService } from '@/lib/services/currencyService';
import { getDecryptedCurrencyConfigInternal as getDecryptedCurrencyConfig } from '@/lib/integrations/internal-secrets';
import type { ExchangeRates } from '@/lib/services/currencyService';

const HOUR = 3600_000;
const cache = new Map<string, { rates: ExchangeRates | null; expiresAt: number }>();
const pending = new Map<string, Promise<ExchangeRates | null>>();

function logFailure(error: unknown): null {
  console.error('[providerRates]', error instanceof Error ? error.message : 'Unknown error');
  return null;
}

export async function providerRates(baseCurrency: string): Promise<ExchangeRates | null> {
  const config = await getDecryptedCurrencyConfig().catch(logFailure);
  if (!config) return null;
  // A corrected key must not wait for the previous key's failure to expire.
  const account = createHash('sha256').update(config.apiKey ?? '').digest('hex');
  const key = `${config.provider}-${account}-${baseCurrency}`;
  const cached = cache.get(key);
  if (cached && Date.now() < cached.expiresAt) return cached.rates;
  const active = pending.get(key);
  if (active) return active;

  const request = Promise.resolve().then(() =>
    createCurrencyService(config.provider, config.apiKey || undefined).fetchRates(baseCurrency),
  ).catch(logFailure).then(rates => {
    const now = Date.now();
    // Refresh on the hour for the dashboard. Failures back off across hour boundaries.
    const expiresAt = rates ? now - now % HOUR + HOUR : now + 60_000;
    cache.set(key, { rates, expiresAt });
    if (cache.size > 20) cache.delete(cache.keys().next().value!);
    return rates;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
