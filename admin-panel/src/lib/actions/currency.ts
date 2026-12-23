'use server'

import { createClient } from '@/lib/supabase/server'
import { createCurrencyService, type ExchangeRates } from '@/lib/services/currencyService'
import { getDecryptedCurrencyConfigInternal as getDecryptedCurrencyConfig } from '@/lib/integrations/internal-secrets'
import { withAdminAuth } from '@/lib/actions/admin-auth'

// ============================================
// SERVER-SIDE CACHE FOR EXCHANGE RATES
// ============================================
// Cache rates for 1 hour to avoid hammering external APIs
// Key format: `${provider}-${baseCurrency}-${hourTimestamp}`

interface CachedRates {
  rates: ExchangeRates
  expiresAt: number
}

const ratesCache = new Map<string, CachedRates>()
const CACHE_TTL = 60 * 60 * 1000 // 1 hour

function getCacheKey(provider: string, baseCurrency: string): string {
  // Round to nearest hour to maximize cache hits
  const hourTimestamp = Math.floor(Date.now() / CACHE_TTL)
  return `${provider}-${baseCurrency}-${hourTimestamp}`
}

function getCachedRates(provider: string, baseCurrency: string): ExchangeRates | null {
  const key = getCacheKey(provider, baseCurrency)
  const cached = ratesCache.get(key)

  if (!cached) return null

  // Check expiry
  if (Date.now() > cached.expiresAt) {
    ratesCache.delete(key)
    return null
  }

  return cached.rates
}

function setCachedRates(provider: string, baseCurrency: string, rates: ExchangeRates): void {
  const key = getCacheKey(provider, baseCurrency)
  ratesCache.set(key, {
    rates,
    expiresAt: Date.now() + CACHE_TTL
  })

  // Clean up old cache entries (keep only last 20)
  if (ratesCache.size > 20) {
    const firstKey = ratesCache.keys().next().value
    if (firstKey) ratesCache.delete(firstKey)
  }
}

/**
 * Fetch exchange rates (cached for 1 hour)
 * OPTIMIZED: Uses server-side cache to avoid redundant API calls
 * Priority: Database config > .env config > manual fallback
 */
export async function getExchangeRates(baseCurrency: string = 'USD'): Promise<ExchangeRates | null> {
  const result = await withAdminAuth<ExchangeRates | null>(async () => {
    try {
      // Get decrypted config from database (priority) or .env (fallback)
      const config = await getDecryptedCurrencyConfig()

      if (!config) {
        console.error('[getExchangeRates] No currency config found')
        return { success: true, data: null }
      }

      // Check cache first
      const cached = getCachedRates(config.provider, baseCurrency)
      if (cached) {
        return { success: true, data: cached }
      }

      const currencyService = createCurrencyService(config.provider, config.apiKey || undefined)
      const rates = await currencyService.fetchRates(baseCurrency)

      if (rates) {
        setCachedRates(config.provider, baseCurrency, rates)
      }

      return { success: true, data: rates }
    } catch (error: any) {
      console.error('Error fetching exchange rates:', error)
      return { success: true, data: null }
    }
  })
  return result.success ? (result.data ?? null) : null
}

/**
 * Get all unique currencies used in transactions
 */
export async function getUsedCurrencies(): Promise<string[]> {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('payment_transactions')
    .select('currency')
    .in('status', ['completed', 'partially_refunded'])

  if (error) {
    console.error('Error fetching currencies:', error)
    return []
  }

  const currencies = [...new Set(data?.map((row) => row.currency) || [])]
  return currencies.sort()
}
