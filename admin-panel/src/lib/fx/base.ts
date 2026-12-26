/** The product currency side of a converted order, as saved on it. Without a conversion every value is null. */
import type { Database } from '@/types/database';

export type ExchangeRow = Pick<Database['public']['Tables']['payment_transactions']['Row'],
  'base_currency' | 'base_amount' | 'fx_rate' | 'fx_rate_mid' | 'fx_margin_bps' | 'fx_source' | 'fx_rate_at'>;

/** The share of the base value that `part` minor units of an order of `total` are. Take differences of running totals,
 * so partial refunds add up. Same rounding as report_returned() in SQL. */
export function baseShare(baseAmount: number, total: number, part: number): number {
  return total ? Math.round((baseAmount * part) / total) : 0;
}

export function exchangeFields(row: Partial<ExchangeRow>) {
  return {
    baseAmount: row.base_amount ?? null,
    baseCurrency: row.base_currency ?? null,
    exchangeRate: row.fx_rate == null ? null : String(row.fx_rate),
    exchangeRateMid: row.fx_rate_mid == null ? null : String(row.fx_rate_mid),
    exchangeMarginBps: row.fx_margin_bps ?? null,
    exchangeRateSource: row.fx_source ?? null,
    exchangeRateAt: row.fx_rate_at ? new Date(row.fx_rate_at).toISOString() : null,
  };
}
