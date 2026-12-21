import 'server-only';
import { createCurrencyService } from '@/lib/services/currencyService';
import { getDecryptedCurrencyConfigInternal as getDecryptedCurrencyConfig } from '@/lib/integrations/internal-secrets';
import type { ExchangeRates } from '@/lib/services/currencyService';

// ============================================
// SERVER-SIDE CACHE FOR EXCHANGE RATES
// ============================================
// Cache rates for 1 hour to avoid hammering external APIs
// Key format: `${provider}-${baseCurrency}-${hourTimestamp}`

interface CachedRates {
  rates: ExchangeRates;
  expiresAt: number;
}

const ratesCache = new Map<string, CachedRates>();
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

function getCacheKey(provider: string, baseCurrency: string): string {
  // Round to nearest hour to maximize cache hits
  const hourTimestamp = Math.floor(Date.now() / CACHE_TTL);
  return `${provider}-${baseCurrency}-${hourTimestamp}`;
}

function getCachedRates(provider: string, baseCurrency: string): ExchangeRates | null {
  const key = getCacheKey(provider, baseCurrency);
  const cached = ratesCache.get(key);

  if (!cached) return null;

  // Check expiry
  if (Date.now() > cached.expiresAt) {
    ratesCache.delete(key);
    return null;
  }

  return cached.rates;
}

function setCachedRates(provider: string, baseCurrency: string, rates: ExchangeRates): void {
  const key = getCacheKey(provider, baseCurrency);
  ratesCache.set(key, {
    rates,
    expiresAt: Date.now() + CACHE_TTL,
  });

  // Clean up old cache entries (keep only last 20)
  if (ratesCache.size > 20) {
    const firstKey = ratesCache.keys().next().value;
    if (firstKey) ratesCache.delete(firstKey);
  }
}

export async function providerRates(baseCurrency: string): Promise<ExchangeRates | null> {
  try {
    const config = await getDecryptedCurrencyConfig();
    if (!config) return null;
    const cached = getCachedRates(config.provider, baseCurrency);
    if (cached) return cached;
    const service = createCurrencyService(config.provider, config.apiKey || undefined);
    const rates = await service.fetchRates(baseCurrency);
    if (rates) setCachedRates(config.provider, baseCurrency, rates);
    return rates;
  } catch {
    return null;
  }
}
