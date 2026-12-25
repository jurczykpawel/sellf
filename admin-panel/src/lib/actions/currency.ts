'use server'

import { createClient } from '@/lib/supabase/server'
import { createCurrencyService, type ExchangeRates } from '@/lib/services/currencyService'
import { getDecryptedCurrencyConfigInternal as getDecryptedCurrencyConfig } from '@/lib/integrations/internal-secrets'
import { withAdminAuth } from '@/lib/actions/admin-auth'

import { providerRates } from '@/lib/fx/provider'

/**
 * Fetch exchange rates (cached for 1 hour)
 * OPTIMIZED: Uses server-side cache to avoid redundant API calls
 * Priority: Database config > .env config > manual fallback
 */
export async function getExchangeRates(baseCurrency: string = 'USD'): Promise<ExchangeRates | null> {
  const result = await withAdminAuth<ExchangeRates | null>(async () => {
    return { success: true, data: await providerRates(baseCurrency) }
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
