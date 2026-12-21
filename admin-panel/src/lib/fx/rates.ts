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

export async function chooseCurrency(
  shop: SalesSettings,
  base: string,
  cookie: string | null | undefined,
  headers: Pick<Headers, 'get'>,
): Promise<{ currency: string; fx: Quote | null }> {
  const fallback = { currency: base, fx: null };
  if (shop.foreign_sales_mode !== 'convert') return fallback;
  const country = headers.get('cf-ipcountry') ?? headers.get('x-vercel-ip-country');
  const mapped =
    shop.countries.find((c) => c.country === country)?.currency ??
    (country === 'PL' ? shop.default_currency : null);
  for (const currency of new Set([cookie, mapped])) {
    if (!currency) continue;
    if (currency === base) return fallback;
    const row = shop.currencies.find((c) => c.currency === currency);
    if (!row?.enabled && currency !== shop.default_currency) continue;
    const fx = await rateFor(
      base,
      row ?? {
        currency,
        enabled: true,
        rate_mode: 'auto',
        margin_bps: null,
        fixed_rate: null,
        fixed_rate_base: null,
        rounding_enabled: null,
      },
      shop.fx_margin_bps,
    );
    if (fx) return { currency, fx };
  }
  return fallback;
}
