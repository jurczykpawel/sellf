/** Resolve an explicit checkout choice. Only a reusable, bound Stripe session can supply a prior quote. */
import 'server-only';
import { z } from 'zod';
import { rateFor, saleCurrency } from '@/lib/fx/rates';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Quote } from '@/lib/fx/rates';
import type { Database } from '@/types/database';

export const checkoutCurrency = z.string().regex(/^[A-Za-z]{3}$/).toUpperCase().optional();
export const productCurrencyRequired = { code: 'PRODUCT_CURRENCY_REQUIRED', error: 'Please use the product currency.' };
export const currencyUnavailable = { code: 'CURRENCY_UNAVAILABLE', error: 'Selected currency is unavailable.' };

export interface CheckoutFX {
  currency: string;
  rounding: boolean;
  quote: Quote;
  /** The rate comes from the open order. */
  saved: boolean;
}

type Client = SupabaseClient<Database>;

async function savedQuote(db: Client, session: string, base: string, target: string): Promise<Pick<CheckoutFX, 'quote' | 'rounding'> | null> {
  const { data, error } = await db.from('payment_transactions')
    .select('metadata,fx_rate,fx_rate_mid,fx_margin_bps,fx_source,fx_rate_at')
    .eq('session_id', session).eq('status', 'pending').eq('currency', target).eq('base_currency', base).maybeSingle();
  if (error) console.error('[checkoutFX] Saved rate unavailable:', error.message);
  if (!data) return null;
  const { fx_rate, fx_rate_mid, fx_margin_bps, fx_source, fx_rate_at } = data;
  if (!fx_rate || !fx_rate_mid || fx_margin_bps == null || !fx_source || !fx_rate_at) return null;
  const rounding = (data.metadata as Record<string, unknown> | null)?.fx_rounding;
  if (typeof rounding !== 'boolean') return null;
  return { rounding, quote: { fx_rate, fx_rate_mid, fx_margin_bps, fx_source, fx_rate_at } };
}

/** Pass the reusable session to keep its rate and price endings; without them it gets a fresh quote (`saved: false`). */
export async function checkoutFX(db: Client, base: string, currency: string, session?: string): Promise<CheckoutFX | null> {
  const [{ data: shop }, { data: settings }] = await Promise.all([
    db.from('shop_config').select('default_currency,foreign_sales_mode,fx_margin_bps,fx_rounding_enabled').single(),
    db.from('sales_currencies').select('currency,enabled,rate_mode,fixed_rate,fixed_rate_base,margin_bps,rounding_enabled')
      .eq('currency', currency).maybeSingle(),
  ]);
  if (shop?.foreign_sales_mode !== 'convert') return null;
  const row = saleCurrency(shop, currency, settings);
  if (!row) return null;
  const saved = session ? await savedQuote(db, session, base, currency) : null;
  if (saved) return { currency, ...saved, saved: true };
  const quote = await rateFor(base, row, shop.fx_margin_bps);
  return quote && { currency, quote, rounding: shop.fx_rounding_enabled && row.rounding_enabled !== false, saved: false };
}
