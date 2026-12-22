/** Sales in EUR at a fixed rate, so no exchange-rate service is asked. Returns the restore step. */
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { supabaseAdmin as db } from './admin-auth';

export async function sellInEuro(): Promise<() => Promise<void>> {
  const { data: shop } = await db.from('shop_config').select('id,default_currency,foreign_sales_mode,fx_margin_bps,fx_rounding_enabled').single().throwOnError();
  const { data: currencies } = await db.from('sales_currencies').select('*').throwOnError();
  await db.from('shop_config').update({ default_currency: 'PLN', foreign_sales_mode: 'convert', fx_margin_bps: 200, fx_rounding_enabled: true })
    .eq('id', shop!.id).throwOnError();
  await db.from('sales_currencies').update({ enabled: false }).neq('currency', 'EUR').throwOnError();
  await db.from('sales_currencies').update({ enabled: true, rate_mode: 'fixed', fixed_rate: 0.22531, fixed_rate_base: 'PLN',
    margin_bps: null, rounding_enabled: null }).eq('currency', 'EUR').throwOnError();
  return async () => {
    await db.from('shop_config').update(shop!).eq('id', shop!.id).throwOnError();
    await db.from('sales_currencies').upsert(currencies!).throwOnError();
  };
}

/** A course for 99.99 zł (regular price 119.99 zł), an add-on for 30 zł and a 10% coupon. */
export async function createCourse(locale: 'pl' | 'en', fields: object = {}) {
  const id = randomUUID(), bump = randomUUID(), code = `ZIMA${id.slice(0, 6).toUpperCase()}`;
  const slug = `buyer-currency-${id}`;
  const names = locale === 'pl' ? ['Automatyzacje w n8n od zera', 'Pakiet szablonów'] : ['n8n automations from scratch', 'Template pack'];
  const tax = { currency: 'PLN', is_active: true, vat_rate: 23, price_includes_vat: true };
  await db.from('products').insert({ id, slug, name: names[0], price: 119.99, sale_price: 99.99, ...tax, ...fields }).throwOnError();
  await db.from('products').insert({ id: bump, slug: `${slug}-extra`, name: names[1], price: 30, ...tax }).throwOnError();
  await db.from('order_bumps').insert({ main_product_id: id, bump_product_id: bump, bump_title: names[1], bump_price: 30, is_active: true }).throwOnError();
  await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 10, exclude_order_bumps: false }).throwOnError();
  return { id, bump, slug, code, bumpName: names[1], remove: async () => {
    const ids = [id, bump];
    for (const table of ['guest_purchases', 'user_product_access', 'payment_transactions']) await db.from(table).delete().in('product_id', ids).throwOnError();
    await db.from('coupons').delete().eq('code', code).throwOnError();
    await db.from('order_bumps').delete().eq('main_product_id', id).throwOnError();
    await db.from('products').delete().in('id', ids).throwOnError();
  } };
}

/** Only this request learns the country; Stripe would refuse an unknown header. */
export async function buyFrom(page: Page, country: string): Promise<void> {
  await page.route('**/api/public/products/*/currency', route => route.continue({ headers: { ...route.request().headers(), 'cf-ipcountry': country } }));
}

/** Screenshots for the release report, taken only when their directory is given. */
export async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.EVIDENCE_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}
