/** Currencies a buyer may choose for one product, with the applied rates. The product page itself stays cached.
 * @see src/lib/fx/rates.ts
 */
import { NextResponse } from 'next/server';
import { BUYER_CURRENCY_COOKIE, canConvert } from '@/lib/fx/buyer';
import { currencyOffer } from '@/lib/fx/rates';
import { decideProductAccessOutcome } from '@/lib/payment/product-access-decision';
import { checkRateLimit } from '@/lib/rate-limiting';
import { createAdminClient } from '@/lib/supabase/admin';
import type { NextRequest } from 'next/server';

const headers = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number, extra?: Record<string, string>) =>
  NextResponse.json({ error }, { status, headers: { ...headers, ...extra } });

export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  try {
    if (!await checkRateLimit('product_currency', 120, 1)) return fail('Rate limited', 429, { 'Retry-After': '60' });
    const { slug } = await params;
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(slug)) return fail('Not found', 404);
    const db = createAdminClient();
    const { data: product, error } = await db.from('products')
      .select('id,archived_at,price,currency,allow_custom_price,event_mode,product_type,sales_mode,is_active,available_from,available_until')
      .eq('slug', slug).maybeSingle();
    if (error) return fail('Currency unavailable', 503);
    if (!product || decideProductAccessOutcome({ user: null, product, userAccess: null, now: new Date() }).kind !== 'redirect-checkout') {
      return fail('Not found', 404);
    }
    const [shop, rows, countries] = await Promise.all([
      db.from('shop_config').select('default_currency,foreign_sales_mode,fx_margin_bps,fx_rounding_enabled').single(),
      db.from('sales_currencies').select('currency,enabled,rate_mode,fixed_rate,fixed_rate_base,margin_bps,rounding_enabled')
        .eq('enabled', true).order('currency'),
      db.from('sales_currency_countries').select('country,currency'),
    ]);
    if (!shop.data || !rows.data || !countries.data) return fail('Currency unavailable', 503);
    return NextResponse.json(await currencyOffer({
      ...shop.data, foreign_sales_mode: canConvert(product) ? shop.data.foreign_sales_mode : 'off',
      currencies: rows.data, countries: countries.data,
    }, product.currency, request.cookies.get(BUYER_CURRENCY_COOKIE)?.value, request.headers), { headers });
  } catch (error) {
    console.error('[product-currency]', error instanceof Error ? error.message : 'Unknown error');
    return fail('Currency unavailable', 503);
  }
}
