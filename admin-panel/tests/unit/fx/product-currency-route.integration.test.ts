/** Public currency choice for one product, read from the local database. @see src/app/api/public/products/[slug]/currency/route.ts */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/public/products/[slug]/currency/route';
import { checkRateLimit } from '@/lib/rate-limiting';
import { createAdminClient } from '@/lib/supabase/admin';
import { providerRates } from '@/lib/fx/provider';

vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: vi.fn(async () => true) }));
vi.mock('@/lib/fx/provider', () => ({ providerRates: vi.fn() }));

const db = createAdminClient();
const id = crypto.randomUUID();
const settings = () => db.from('shop_config').select('id,foreign_sales_mode,fx_margin_bps,fx_rounding_enabled,default_currency').single().throwOnError();
const currencies = () => db.from('sales_currencies').select('*').throwOnError();
let shop: Awaited<ReturnType<typeof settings>>['data'];
let rows: Awaited<ReturnType<typeof currencies>>['data'];
const day = 24 * 3600_000;
const rates = (age = day, base = 'PLN') => ({ base, source: 'ecb', timestamp: Date.now() - age, rates: { EUR: 0.22531, USD: 0.24117, JPY: 37.5, PLN: 4.4 } });
const product = (fields: object) => db.from('products').update(fields).eq('id', id).throwOnError();

beforeEach(async () => {
  vi.mocked(checkRateLimit).mockResolvedValue(true);
  vi.mocked(providerRates).mockImplementation(async base => rates(day, base));
  shop = (await settings()).data;
  rows = (await currencies()).data;
  await db.from('shop_config').update({ foreign_sales_mode: 'convert', fx_margin_bps: 200, fx_rounding_enabled: true, default_currency: 'PLN' }).eq('id', shop.id).throwOnError();
  await db.from('sales_currencies').update({ enabled: false, rate_mode: 'auto', margin_bps: null, rounding_enabled: null }).neq('currency', '').throwOnError();
  await db.from('sales_currencies').update({ enabled: true }).in('currency', ['EUR', 'JPY']).throwOnError();
  await db.from('products').insert({ id, name: id, slug: id, price: 99.99, currency: 'PLN', is_active: true }).throwOnError();
});
afterEach(async () => {
  await db.from('shop_config').update(shop).eq('id', shop.id).throwOnError();
  await db.from('sales_currencies').upsert(rows).throwOnError();
  await db.from('products').delete().eq('id', id).throwOnError();
});
async function read(headers: Record<string, string> = {}, slug = id) {
  const response = await GET(new NextRequest(`http://localhost/api/public/products/${slug}/currency`, { headers }), { params: Promise.resolve({ slug }) });
  return { response, body: await response.json() };
}
const de = { 'cf-ipcountry': 'DE' };

it('suggests EUR for Germany with the applied rate only', async () => {
  const { response, body } = await read(de);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(body).toEqual({ base: 'PLN', currency: 'EUR', reason: 'country', country: 'DE', currencies: [
    { currency: 'EUR', rate: 0.2298162, rounding: true, rateAt: expect.any(String) },
    { currency: 'JPY', rate: 38.25, rounding: true, rateAt: expect.any(String) },
  ] });
  expect(JSON.stringify(body)).not.toMatch(/margin|mid|ecb|source/i);
});
it('prefers the saved choice over the country, including the product currency', async () => {
  expect((await read({ ...de, cookie: 'sellf_currency=JPY' })).body).toMatchObject({ currency: 'JPY', reason: 'choice', country: null });
  expect((await read({ ...de, cookie: 'sellf_currency=PLN' })).body).toMatchObject({ currency: 'PLN', reason: 'choice' });
  expect((await read({ ...de, cookie: 'sellf_currency=USD' })).body).toMatchObject({ currency: 'EUR', reason: 'country' });
});
it('uses the product currency without a country, for an unmapped country and for a disabled one', async () => {
  for (const headers of [{}, { 'cf-ipcountry': 'IN' }, { 'cf-ipcountry': 'US' }]) {
    expect((await read(headers as Record<string, string>)).body).toMatchObject({ currency: 'PLN', reason: 'product', country: null });
  }
});
it('drops currencies without a fresh rate', async () => {
  vi.mocked(providerRates).mockResolvedValue(rates(145 * 3600_000));
  expect((await read(de)).body).toEqual({ base: 'PLN', currency: 'PLN', reason: 'product', country: null, currencies: [] });
  vi.mocked(providerRates).mockResolvedValue(null);
  expect((await read(de)).body.currencies).toEqual([]);
});
it('offers the shop currency for a product priced in another one', async () => {
  await product({ currency: 'USD' });
  const { body } = await read({ 'cf-ipcountry': 'PL' });
  expect(body).toMatchObject({ base: 'USD', currency: 'PLN', reason: 'country', country: 'PL' });
});
it('reports switched off price endings', async () => {
  await db.from('sales_currencies').update({ rounding_enabled: false }).eq('currency', 'EUR').throwOnError();
  expect((await read(de)).body.currencies.map((item: { rounding: boolean }) => item.rounding)).toEqual([false, true]);
});
it.each([
  ['a free product', { price: 0 }],
  ['an event', { event_mode: true }],
  ['a subscription', { product_type: 'subscription', recurring_price: 20, billing_interval: 'month', billing_interval_count: 1 }],
])('keeps the product currency for %s', async (_, fields) => {
  await product(fields);
  expect((await read(de)).body).toMatchObject({ currency: 'PLN', reason: 'product', currencies: [] });
  expect(providerRates).not.toHaveBeenCalled();
});
it('keeps the product currency when foreign sales are off', async () => {
  await db.from('shop_config').update({ foreign_sales_mode: 'off' }).eq('id', shop.id).throwOnError();
  expect((await read(de)).body).toMatchObject({ currency: 'PLN', reason: 'product', currencies: [] });
});
it('limits requests and refuses unknown products', async () => {
  expect((await read({}, 'bad slug')).response.status).toBe(404);
  expect((await read({}, 'missing-' + id)).response.status).toBe(404);
  vi.mocked(checkRateLimit).mockResolvedValue(false);
  const { response } = await read(de);
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('60');
});
