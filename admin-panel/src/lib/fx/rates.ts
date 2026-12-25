import 'server-only';
import { applyMargin } from '@/lib/fx/prices';
import { providerRates } from '@/lib/fx/provider';
import type { Database } from '@/types/database';

type Tables = Database['public']['Tables'];
export type SalesCurrency = Omit<Tables['sales_currencies']['Row'], 'updated_at' | 'updated_by'>;
export interface SalesSettings {
  default_currency: string;
  foreign_sales_mode: string;
  fx_margin_bps: number;
  fx_rounding_enabled: boolean;
  currencies: SalesCurrency[];
  countries: { country: string; currency: string }[];
}
export interface Quote extends ReturnType<typeof applyMargin> {
  fx_source: string;
  fx_rate_at: string;
}

export async function rateFor(
  base: string,
  row: SalesCurrency,
  margin: number,
  load = providerRates,
): Promise<Quote | null> {
  const fixed = row.rate_mode === 'fixed' && row.fixed_rate_base === base;
  const rates = fixed ? null : await load(base);
  const now = Date.now();
  const at = fixed ? now : rates?.timestamp;
  const mid = fixed ? row.fixed_rate : rates?.rates?.[row.currency];
  if (!fixed && rates?.base !== base) return null;
  if (
    !at ||
    at <= now - 144 * 3600000 ||
    at > now + 300000 ||
    typeof mid !== 'number' ||
    !Number.isFinite(mid) ||
    mid <= 0
  )
    return null;
  const quote = applyMargin(mid, row.margin_bps ?? margin);
  if (!quote.fx_rate_mid || quote.fx_rate >= 1e10) return null;
  return { ...quote, fx_source: fixed ? 'fixed' : rates!.source, fx_rate_at: new Date(at).toISOString() };
}

/** The shop currency needs no settings row: it is always offered at the automatic rate. */
export function saleCurrency(shop: Pick<SalesSettings, 'default_currency'>, currency: string, row?: SalesCurrency | null): SalesCurrency | null {
  if (row && (row.enabled || currency === shop.default_currency)) return row;
  return currency === shop.default_currency
    ? { currency, enabled: true, rate_mode: 'auto', margin_bps: null, fixed_rate: null, fixed_rate_base: null, rounding_enabled: null }
    : null;
}

export interface CurrencyOffer {
  /** Product currency. */
  base: string;
  currency: string;
  reason: 'choice' | 'country' | 'product';
  /** Set only when it decided the currency. */
  country: string | null;
  currencies: { currency: string; rate: number; rounding: boolean; rateAt: string }[];
}

/** What a buyer may pay in: every sale currency with a usable rate, and the saved choice, country or product currency. */
export async function currencyOffer(
  shop: SalesSettings,
  base: string,
  cookie: string | null | undefined,
  headers: Pick<Headers, 'get'>,
): Promise<CurrencyOffer> {
  const offer: CurrencyOffer = { base, currency: base, reason: 'product', country: null, currencies: [] };
  if (shop.foreign_sales_mode !== 'convert') return offer;
  const names = new Set([shop.default_currency, ...shop.currencies.map(row => row.currency)]);
  names.delete(base);
  const quoted = await Promise.all([...names].map(async currency => {
    const row = saleCurrency(shop, currency, shop.currencies.find(item => item.currency === currency));
    const quote = row && await rateFor(base, row, shop.fx_margin_bps);
    return quote ? [{ currency, rate: quote.fx_rate, rateAt: quote.fx_rate_at,
      rounding: shop.fx_rounding_enabled && row.rounding_enabled !== false }] : [];
  }));
  offer.currencies = quoted.flat();
  const available = (currency: string | null | undefined): currency is string =>
    currency === base || offer.currencies.some(item => item.currency === currency);
  if (available(cookie)) return { ...offer, currency: cookie, reason: 'choice' };
  const country = headers.get('cf-ipcountry') ?? headers.get('x-vercel-ip-country');
  const mapped = shop.countries.find(item => item.country === country)?.currency ?? (country === 'PL' ? shop.default_currency : null);
  // The product currency needs no explanation.
  return available(mapped) && mapped !== base ? { ...offer, currency: mapped, reason: 'country', country } : offer;
}
