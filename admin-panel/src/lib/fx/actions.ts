'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { withAdminAuth } from '@/lib/actions/admin-auth';
import { providerRates } from '@/lib/fx/provider';
import { rateFor } from '@/lib/fx/rates';
import { settingsSchema } from '@/lib/fx/settings';
import { publicCacheKey } from '@/lib/public-cache';
import { cacheDel } from '@/lib/redis/cache';
import type { SalesSettings, Quote, SalesCurrency } from '@/lib/fx/rates';

export interface Preview extends SalesSettings {
  rates: Record<string, Quote | null>;
}

const fields = 'currency,enabled,rate_mode,fixed_rate,fixed_rate_base,margin_bps,rounding_enabled';

export async function getForeignSales() {
  return withAdminAuth<Preview>(async ({ supabase }) => {
    const [shop, rows, locations] = await Promise.all([
      supabase
        .from('shop_config')
        .select('default_currency,foreign_sales_mode,fx_margin_bps,fx_rounding_enabled')
        .single(),
      supabase.from('sales_currencies').select(fields).order('enabled', { ascending: false }).order('currency'),
      supabase.from('sales_currency_countries').select('country,currency').order('country'),
    ]);
    if (!shop.data || !rows.data || !locations.data) return { success: false };
    const base = shop.data.default_currency;
    const currencies = rows.data.filter((row) => row.currency !== base);
    const priority = ['CZK', 'CHF', 'SEK'];
    const rank = (row: SalesCurrency) => row.enabled ? -1 :
      priority.includes(row.currency) ? priority.indexOf(row.currency) : priority.length;
    currencies.sort((a, b) => rank(a) - rank(b));
    const market = providerRates(base);
    const rates: Preview['rates'] = {};
    for (const row of currencies)
      rates[row.currency] = await rateFor(base, row, shop.data.fx_margin_bps, () => market);
    return { success: true, data: { ...shop.data, currencies, countries: locations.data, rates } };
  });
}

export async function saveForeignSales(input: unknown) {
  return withAdminAuth(
    async ({ supabase }) => {
      const parsed = settingsSchema.safeParse(input);
      if (!parsed.success)
        return {
          success: false,
          errorCode: parsed.error.issues.some((i) => i.path[0] === 'fx_margin_bps')
            ? 'invalidMargin'
            : 'invalidSettings',
        };
      const { currencies: changes, ...global } = parsed.data;
      const currencies: SalesCurrency[] = [];
      if (changes.length) {
        // Keep per-currency overrides server-side. Only submit changed switches to the RPC.
        const { data } = await supabase
          .from('sales_currencies')
          .select(fields)
          .in(
            'currency',
            changes.map((c) => c.currency),
          );
        if (!data || data.length !== changes.length) return { success: false };
        for (const row of data)
          currencies.push({ ...row, enabled: changes.find((c) => c.currency === row.currency)!.enabled });
      }
      const { error } = await supabase.rpc('admin_update_foreign_sales_settings', {
        p_settings: { ...global, currencies },
      });
      if (error) return { success: false };
      await cacheDel(publicCacheKey(['shop-config']));
      revalidateTag('shop-config', { expire: 0 });
      revalidatePath('/dashboard', 'layout');
      return { success: true };
    },
    { mutating: true },
  );
}
