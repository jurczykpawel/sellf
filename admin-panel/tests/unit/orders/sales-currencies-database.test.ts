/**
 * Currency model, stage 1 (C1, 2026.12.6): settings and tables of the shop's own currency conversion, the exchange
 * fields of an order and their checks in place_order, the coupon in the base currency and the cart on a frozen rate.
 * A shop with foreign_sales_mode = 'off' places orders exactly as before.
 * @see supabase/migrations/20261225090000_release_2026_12_7.sql ("C1: sales currencies")
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const url = process.env.SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const anon = createClient(url, anonKey, { auth: { persistSession: false } });
const products: string[] = []; const txs: string[] = []; const coupons: string[] = []; const users: string[] = [];
const email = `fx-${crypto.randomUUID()}@example.com`;
let admin: { id: string; client: SupabaseClient };
let buyer: { id: string; client: SupabaseClient };
let bumpId: string;

// 1 PLN = 0.22531 EUR (ECB) + 2% margin = 0.2298162 EUR. 22.99 EUR / 0.2298162 = 100.036464 PLN = 10003.6464 grosze.
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const FX = { base_currency: 'PLN', base_amount: 10004, fx_rate: 0.2298162, fx_rate_mid: 0.22531, fx_margin_bps: 200,
  fx_source: 'ecb', fx_rate_at: hoursAgo(1) };

const migrationFile = path.resolve(__dirname, '../../../../supabase/migrations/20261225090000_release_2026_12_7.sql');
/** The currencies the migration seeds (what _seed_sales_currencies() inserts). */
const seededCurrencies = [...readFileSync(migrationFile, 'utf8').match(/unnest\(ARRAY\[([^\]]+)\]\) AS c/)![1].matchAll(/'([A-Z]{3})'/g)].map(m => m[1]).sort();

async function checked<T>(r: { data: T; error: unknown }): Promise<NonNullable<T>> {
  if (r.error) throw r.error; return r.data!;
}
async function signedInUser(prefix: string, isAdmin: boolean) {
  const userEmail = `${prefix}-${crypto.randomUUID()}@example.com`; const password = 'Fx-test-password-123!';
  const id = (await checked(await db.auth.admin.createUser({ email: userEmail, password, email_confirm: true }))).user.id;
  users.push(id);
  if (isAdmin) await checked(await db.from('admin_users').insert({ user_id: id }));
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  await checked(await client.auth.signInWithPassword({ email: userEmail, password }));
  return { id, client };
}

// Global settings every test may change are restored after each test.
type Snapshot = { shop: Record<string, unknown>; currencies: Record<string, unknown>[]; countries: Record<string, unknown>[] };
let snapshot: Snapshot;
async function takeSnapshot(): Promise<Snapshot> {
  return {
    shop: await checked(await db.from('shop_config').select('id,foreign_sales_mode,fx_margin_bps,fx_rounding_enabled').single()),
    currencies: await checked(await db.from('sales_currencies').select('*')),
    countries: await checked(await db.from('sales_currency_countries').select('*')),
  };
}
async function restoreSnapshot(s: Snapshot) {
  const { id, ...shop } = s.shop;
  await checked(await db.from('shop_config').update(shop).eq('id', id as string));
  const keptCurrencies = s.currencies.map(c => c.currency as string);
  const addedCurrencies = (await checked(await db.from('sales_currencies').select('currency'))).map(c => c.currency).filter(c => !keptCurrencies.includes(c));
  if (addedCurrencies.length) await checked(await db.from('sales_currencies').delete().in('currency', addedCurrencies));
  await checked(await db.from('sales_currencies').upsert(s.currencies));
  const keptCountries = s.countries.map(c => c.country as string);
  const addedCountries = (await checked(await db.from('sales_currency_countries').select('country'))).map(c => c.country).filter(c => !keptCountries.includes(c));
  if (addedCountries.length) await checked(await db.from('sales_currency_countries').delete().in('country', addedCountries));
  if (s.countries.length) await checked(await db.from('sales_currency_countries').upsert(s.countries));
}
/** Puts the settings these tests rely on in place, whatever an earlier test file left behind. */
async function prepareSettings() {
  await checked(await db.rpc('_seed_sales_currencies'));
  await checked(await db.from('shop_config').update({ foreign_sales_mode: 'off', fx_margin_bps: 200, fx_rounding_enabled: true }).eq('id', snapshot.shop.id as string));
  await checked(await db.from('sales_currencies').update({ rate_mode: 'auto', fixed_rate: null, fixed_rate_base: null, margin_bps: null, rounding_enabled: null }).in('currency', seededCurrencies));
  await checked(await db.from('sales_currencies').update({ enabled: true }).in('currency', ['EUR', 'USD', 'GBP']));
  await checked(await db.from('sales_currencies').update({ enabled: false }).in('currency', seededCurrencies.filter(c => !['EUR', 'USD', 'GBP'].includes(c))));
}
async function setForeignSales(mode: 'off' | 'convert') {
  await checked(await db.from('shop_config').update({ foreign_sales_mode: mode }).eq('id', snapshot.shop.id as string));
}

beforeAll(async () => {
  for (const currency of ['PLN', 'PLN']) {
    const slug = `fx-${crypto.randomUUID()}`;
    products.push((await checked(await db.from('products').insert({ name: slug, slug, price: 99.99, currency, is_active: true }).select('id').single())).id);
  }
  bumpId = (await checked(await db.from('order_bumps').insert({ main_product_id: products[0], bump_product_id: products[1], bump_title: 'Extra' }).select('id').single())).id;
  admin = await signedInUser('fx-admin', true);
  buyer = await signedInUser('fx-buyer', false);
});
beforeEach(async () => { snapshot = await takeSnapshot(); await prepareSettings(); });
afterEach(async () => { await restoreSnapshot(snapshot); });
afterAll(async () => {
  await db.from('coupon_redemptions').delete().in('coupon_id', coupons);
  await db.from('coupon_reservations').delete().in('coupon_id', coupons);
  await db.from('payment_transactions').delete().in('id', txs);
  await db.from('coupons').delete().in('id', coupons);
  await db.from('order_bumps').delete().eq('id', bumpId);
  await db.from('products').delete().in('id', products);
  await db.from('audit_log').delete().in('performed_by', users);
  await db.from('admin_users').delete().in('user_id', users);
  for (const id of users) await db.auth.admin.deleteUser(id);
});

const sessionId = () => `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
function eurLine(extra: Record<string, unknown> = {}) {
  return { product_id: products[0], item_type: 'main_product', quantity: 1, unit_price: 22.99, total_price: 22.99,
    discounted_total: 22.99, base_discounted_total: 100.04, currency: 'EUR', product_name: 'Main', ...extra };
}
function eurOrder(extra: Record<string, unknown> = {}) {
  return { payment_provider: 'stripe', product_id: products[0], customer_email: email, currency: 'EUR',
    session_id: sessionId(), fx: FX, ...extra };
}
async function place(p_order: Record<string, unknown>, p_lines: Record<string, unknown>[]) {
  const result = await db.rpc('place_order', { p_order, p_lines });
  if (result.data?.transaction_id) txs.push(result.data.transaction_id);
  return result;
}
const FX_COLUMNS = 'base_currency,base_amount,fx_rate,fx_rate_mid,fx_margin_bps,fx_source,fx_rate_at';

describe('payment_transactions exchange fields', () => {
  it('refuses a partial set of fields and a base currency equal to the charged currency', async () => {
    const plain = await place({ payment_provider: 'stripe', product_id: products[0], customer_email: email, currency: 'PLN', session_id: sessionId() },
      [{ ...eurLine({ currency: 'PLN', unit_price: 99.99, total_price: 99.99, discounted_total: 99.99 }), base_discounted_total: undefined }]);
    expect(plain.error).toBeNull();
    const id = plain.data.transaction_id as string;
    expect((await db.from('payment_transactions').update({ base_currency: 'EUR', base_amount: 2299 }).eq('id', id)).error?.code).toBe('23514');
    expect((await db.from('payment_transactions').update({ ...FX, base_currency: 'PLN' }).eq('id', id)).error?.code).toBe('23514');
    expect((await db.from('payment_line_items').update({ base_net_amount: 8100 }).eq('transaction_id', id)).error?.code).toBe('23514');
  });
});

describe('sales_currencies and sales_currency_countries', () => {
  it('seeds the currencies of the migration with EUR, USD and GBP enabled, and one currency per country', async () => {
    const rows = await checked(await db.from('sales_currencies').select('currency,enabled,rate_mode').in('currency', seededCurrencies));
    expect(rows.map(r => r.currency).sort()).toEqual(seededCurrencies);
    expect(rows.filter(r => r.enabled).map(r => r.currency).sort()).toEqual(['EUR', 'GBP', 'USD']);
    expect(rows.every(r => r.rate_mode === 'auto')).toBe(true);
    for (const code of seededCurrencies) expect((await checked(await db.rpc('is_convertible_currency', { p_code: code })))).toBe(true);
    const countries = await checked(await db.from('sales_currency_countries').select('country,currency'));
    const byCountry = Object.fromEntries(countries.map(c => [c.country, c.currency]));
    expect(byCountry).toMatchObject({ DE: 'EUR', BG: 'EUR', HR: 'EUR', GB: 'GBP', US: 'USD', CZ: 'CZK', JP: 'JPY', LI: 'CHF' });
    expect(byCountry.PL).toBeUndefined();
  });
  it('refuses a fixed rate without the rate and a second row for the same country', async () => {
    expect((await db.from('sales_currencies').update({ rate_mode: 'fixed', fixed_rate: null }).eq('currency', 'EUR')).error?.code).toBe('23514');
    expect((await db.from('sales_currencies').update({ rate_mode: 'fixed', fixed_rate: 0.23, fixed_rate_base: null }).eq('currency', 'EUR')).error?.code).toBe('23514');
    expect((await db.from('sales_currencies').insert({ currency: 'BGN' })).error?.code).toBe('23514');
    expect((await db.from('sales_currency_countries').insert({ country: 'DE', currency: 'USD' })).error?.code).toBe('23505');
  });
  it('keeps margins and currency rows from visitors and buyers, and lets nobody but the admin RPC write them', async () => {
    const currencies = (client: typeof anon) => client.from('sales_currencies').select('currency').in('currency', seededCurrencies);
    for (const column of ['fx_margin_bps', 'fx_rounding_enabled']) expect((await anon.from('shop_config').select(column)).error?.code).toBe('42501');
    expect((await currencies(anon)).error?.code).toBe('42501');
    expect(await checked(await currencies(buyer.client))).toEqual([]);
    expect(await checked(await currencies(admin.client))).toHaveLength(seededCurrencies.length);
    for (const client of [anon, buyer.client, admin.client]) {
      expect((await checked(await client.from('shop_config').select('foreign_sales_mode').single())).foreign_sales_mode).toBe('off');
      expect((await checked(await client.from('sales_currency_countries').select('country').eq('country', 'DE'))).length).toBe(1);
      expect((await client.from('sales_currencies').insert({ currency: 'VND' })).error?.code).toBe('42501');
      expect((await client.from('sales_currency_countries').insert({ country: 'BR', currency: 'BRL' })).error?.code).toBe('42501');
      expect((await client.from('sales_currencies').update({ enabled: false }).eq('currency', 'EUR')).error?.code).toBe('42501');
      expect((await client.from('sales_currency_countries').delete().eq('country', 'DE')).error?.code).toBe('42501');
    }
  });
});

describe('admin_update_foreign_sales_settings', () => {
  const settings = {
    foreign_sales_mode: 'convert', fx_margin_bps: 150, fx_rounding_enabled: false,
    currencies: [{ currency: 'EUR', enabled: false, rate_mode: 'fixed', fixed_rate: 0.23, fixed_rate_base: 'PLN', margin_bps: 0, rounding_enabled: null },
      { currency: 'CZK', enabled: true, rate_mode: 'auto', fixed_rate: null, fixed_rate_base: null, margin_bps: null, rounding_enabled: null }],
    countries: [{ country: 'BR', currency: 'BRL' }, { country: 'DE', currency: null }],
  };
  it('refuses anonymous and non-admin callers', async () => {
    expect((await anon.rpc('admin_update_foreign_sales_settings', { p_settings: settings })).error?.code).toBe('42501');
    expect((await buyer.client.rpc('admin_update_foreign_sales_settings', { p_settings: settings })).error?.code).toBe('42501');
    expect((await checked(await db.from('shop_config').select('foreign_sales_mode').single())).foreign_sales_mode).toBe('off');
  });
  it('refuses the service role: only a signed-in admin saves the settings', async () => {
    expect((await db.rpc('admin_update_foreign_sales_settings', { p_settings: settings })).error?.code).toBe('42501');
    expect((await checked(await db.from('shop_config').select('foreign_sales_mode').single())).foreign_sales_mode).toBe('off');
  });
  it('saves all settings for an admin with one audit entry in the same transaction', async () => {
    const before = new Date(Date.now() - 5000).toISOString(); // the container clock may lag the host by a few ms
    expect((await admin.client.rpc('admin_update_foreign_sales_settings', { p_settings: settings })).error).toBeNull();
    expect(await checked(await db.from('shop_config').select('foreign_sales_mode,fx_margin_bps,fx_rounding_enabled').single()))
      .toEqual({ foreign_sales_mode: 'convert', fx_margin_bps: 150, fx_rounding_enabled: false });
    expect(await checked(await db.from('sales_currencies').select('enabled,rate_mode,fixed_rate,fixed_rate_base,margin_bps,updated_by').eq('currency', 'EUR').single()))
      .toEqual({ enabled: false, rate_mode: 'fixed', fixed_rate: 0.23, fixed_rate_base: 'PLN', margin_bps: 0, updated_by: admin.id });
    expect((await checked(await db.from('sales_currencies').select('enabled').eq('currency', 'CZK').single())).enabled).toBe(true);
    expect((await checked(await db.from('sales_currency_countries').select('currency').eq('country', 'BR').single())).currency).toBe('BRL');
    expect(await checked(await db.from('sales_currency_countries').select('country').eq('country', 'DE'))).toHaveLength(0);
    const audit = await checked(await db.from('audit_log').select('table_name,operation,performed_by,old_values,new_values')
      .eq('performed_by', admin.id).gte('performed_at', before));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ table_name: 'shop_config', operation: 'UPDATE', performed_by: admin.id,
      old_values: { foreign_sales_mode: 'off' }, new_values: { action: 'foreign_sales_settings_updated', foreign_sales_mode: 'convert' } });
  });
  it.each([
    ['an unknown key', { ...settings, extra: 1 }],
    ['a missing global setting', { foreign_sales_mode: 'convert', fx_margin_bps: 200 }],
    ['a mode outside off/convert', { ...settings, foreign_sales_mode: 'managed' }],
    ['a margin above 10%', { ...settings, fx_margin_bps: 1001 }],
    ['a fractional global margin', { ...settings, fx_margin_bps: 150.5 }],
    ['a fractional currency margin', { ...settings, currencies: [{ ...settings.currencies[1], margin_bps: 150.5 }] }],
    ['a currency outside the list', { ...settings, currencies: [{ ...settings.currencies[1], currency: 'RUB' }] }],
    ['a fixed rate without its rate', { ...settings, currencies: [{ ...settings.currencies[0], fixed_rate: null }] }],
    ['an incomplete currency row', { ...settings, currencies: [{ currency: 'EUR', enabled: true }] }],
    ['a duplicated country', { ...settings, countries: [{ country: 'BR', currency: 'BRL' }, { country: 'BR', currency: 'USD' }] }],
    ['a malformed country', { ...settings, countries: [{ country: 'deu', currency: 'EUR' }] }],
  ])('refuses %s and changes nothing', async (_label, input) => {
    const auditCount = async () => (await checked(await db.from('audit_log').select('id').eq('performed_by', admin.id))).length;
    const before = await auditCount();
    expect((await admin.client.rpc('admin_update_foreign_sales_settings', { p_settings: input })).error).not.toBeNull();
    expect((await checked(await db.from('shop_config').select('foreign_sales_mode').single())).foreign_sales_mode).toBe('off');
    expect((await checked(await db.from('sales_currencies').select('enabled').eq('currency', 'EUR').single())).enabled).toBe(true);
    expect(await auditCount()).toBe(before);
  });
});

describe('place_order with an exchange rate', () => {
  it('stores the rate, the base amount and the base line totals', async () => {
    await setForeignSales('convert');
    const r = await place(eurOrder(), [eurLine()]);
    expect(r.error).toBeNull();
    const tx = await checked(await db.from('payment_transactions').select(`amount,currency,${FX_COLUMNS}`).eq('id', r.data.transaction_id).single());
    expect(tx).toMatchObject({ amount: 2299, currency: 'EUR', base_currency: 'PLN', base_amount: 10004, fx_rate: 0.2298162,
      fx_rate_mid: 0.22531, fx_margin_bps: 200, fx_source: 'ecb' });
    expect(new Date(tx.fx_rate_at as string).toISOString()).toBe(FX.fx_rate_at);
    const line = await checked(await db.from('payment_line_items').select('currency,discounted_total,base_discounted_total,base_net_amount').eq('transaction_id', r.data.transaction_id).single());
    expect(line).toEqual({ currency: 'EUR', discounted_total: 22.99, base_discounted_total: 100.04, base_net_amount: null });
  });
  it('accepts a base amount within one minor unit of amount / rate (10003)', async () => {
    await setForeignSales('convert');
    expect((await place(eurOrder({ fx: { ...FX, base_amount: 10003 } }), [eurLine()])).error).toBeNull();
  });
  it.each([
    ['a base amount beyond one minor unit (10005)', () => [eurOrder({ fx: { ...FX, base_amount: 10005 } }), [eurLine()]]],
    ['a base amount far off (10006)', () => [eurOrder({ fx: { ...FX, base_amount: 10006 } }), [eurLine()]]],
    ['a missing exchange field', () => [eurOrder({ fx: { ...FX, fx_source: undefined } }), [eurLine()]]],
    ['a base currency equal to the order currency', () => [eurOrder({ fx: { ...FX, base_currency: 'EUR' } }), [eurLine()]]],
    ['a base currency other than the product currency', () => [eurOrder({ fx: { ...FX, base_currency: 'USD' } }), [eurLine()]]],
    ['a rate that is not mid rate plus margin', () => [eurOrder({ fx: { ...FX, fx_rate: 0.24 } }), [eurLine()]]],
    ['an unknown rate source', () => [eurOrder({ fx: { ...FX, fx_source: 'guess' } }), [eurLine()]]],
    ['a margin above 10%', () => [eurOrder({ fx: { ...FX, fx_margin_bps: 1001 } }), [eurLine()]]],
    ['a line without its base total', () => [eurOrder(), [eurLine({ base_discounted_total: null })]]],
    ['a line base total off by more than one grosz', () => [eurOrder(), [eurLine({ base_discounted_total: 100.06 })]]],
    ['a bank transfer', () => [eurOrder({ payment_provider: 'bank_transfer', session_id: null }), [eurLine()]]],
    ['a currency the shop does not sell', () => [eurOrder({ currency: 'CZK', fx: { ...FX, fx_rate: 5.6, fx_rate_mid: 5.6, fx_margin_bps: 0, base_amount: 41 } }),
      [eurLine({ currency: 'CZK', unit_price: 2.29, total_price: 2.29, discounted_total: 2.29, base_discounted_total: 0.41 })]]],
  ] as const)('refuses %s without partial rows', async (_label, args) => {
    await setForeignSales('convert');
    const [order, lines] = args();
    const before = await checked(await db.from('payment_transactions').select('id').eq('customer_email', email));
    expect((await place(order as Record<string, unknown>, lines as Record<string, unknown>[])).error).not.toBeNull();
    expect(await checked(await db.from('payment_transactions').select('id').eq('customer_email', email))).toHaveLength(before.length);
  });
  const NO_MARGIN = { ...FX, fx_margin_bps: 0, fx_rate: 0.22531, base_amount: 10204 };
  const eurLine0 = (base: number) => eurLine({ base_discounted_total: base });
  it('refuses a margin other than the shop margin, and takes the margin of the currency when it has its own', async () => {
    await setForeignSales('convert');
    expect((await place(eurOrder({ fx: NO_MARGIN }), [eurLine0(102.04)])).error).not.toBeNull();
    await checked(await db.from('sales_currencies').update({ margin_bps: 0 }).eq('currency', 'EUR'));
    expect((await place(eurOrder({ fx: NO_MARGIN }), [eurLine0(102.04)])).error).toBeNull();
    expect((await place(eurOrder(), [eurLine()])).error).not.toBeNull();
  });
  it('takes a fixed rate only from a currency with a fixed rate, with that rate and base currency', async () => {
    await setForeignSales('convert');
    const fixed = { base_currency: 'PLN', fx_rate_mid: 0.23, fx_margin_bps: 200, fx_rate: 0.2346, base_amount: 9800, fx_source: 'fixed', fx_rate_at: hoursAgo(1000) };
    const order = () => eurOrder({ fx: fixed });
    const lines = () => [eurLine0(98)];
    expect((await place(order(), lines())).error).not.toBeNull();
    await checked(await db.from('sales_currencies').update({ rate_mode: 'fixed', fixed_rate: 0.23, fixed_rate_base: 'PLN' }).eq('currency', 'EUR'));
    expect((await place(order(), lines())).error).toBeNull();
    await checked(await db.from('sales_currencies').update({ fixed_rate: 0.24 }).eq('currency', 'EUR'));
    expect((await place(order(), lines())).error).not.toBeNull();
    await checked(await db.from('sales_currencies').update({ fixed_rate: 0.23, fixed_rate_base: 'USD' }).eq('currency', 'EUR'));
    expect((await place(order(), lines())).error).not.toBeNull();
  });
  it('accepts a rate quote up to 144 hours old and not one from the future', async () => {
    await setForeignSales('convert');
    expect((await place(eurOrder({ fx: { ...FX, fx_rate_at: hoursAgo(143) } }), [eurLine()])).error).toBeNull();
    expect((await place(eurOrder({ fx: { ...FX, fx_rate_at: hoursAgo(145) } }), [eurLine()])).error).not.toBeNull();
    expect((await place(eurOrder({ fx: { ...FX, fx_rate_at: hoursAgo(-10 / 60) } }), [eurLine()])).error).not.toBeNull();
  });
  it('wants the rate exactly round(mid * (1 + margin), 8), no tolerance', async () => {
    await setForeignSales('convert');
    const mid = { ...FX, fx_rate_mid: 0.22531234 }; // x 1.02 = 0.2298185868
    expect((await place(eurOrder({ fx: { ...mid, fx_rate: 0.22981859 } }), [eurLine()])).error).toBeNull();
    expect((await place(eurOrder({ fx: { ...mid, fx_rate: 0.2298186 } }), [eurLine()])).error).not.toBeNull();
    expect((await place(eurOrder({ fx: { ...mid, fx_rate: 0.22981858 } }), [eurLine()])).error).not.toBeNull();
  });
  it('refuses a base amount of 0 for an order above 0 (amount 0 exists only for subscription invoices, which carry no exchange rate)', async () => {
    await setForeignSales('convert');
    const stored = await place(eurOrder(), [eurLine()]);
    expect(stored.error).toBeNull();
    expect((await db.from('payment_transactions').update({ base_amount: 0 }).eq('id', stored.data.transaction_id)).error?.code).toBe('23514');
    // 1 grosz of a EUR product is a fraction of a cent: within one unit of 0, still refused.
    const slug = `fx-${crypto.randomUUID()}`;
    const eurProduct = (await checked(await db.from('products').insert({ name: slug, slug, price: 5, currency: 'EUR', is_active: true }).select('id').single())).id;
    products.push(eurProduct);
    await checked(await db.from('sales_currencies').upsert({ currency: 'PLN', enabled: true }));
    const pln = { base_currency: 'EUR', fx_rate_mid: 4.35, fx_margin_bps: 200, fx_rate: 4.437, fx_source: 'ecb', fx_rate_at: hoursAgo(1) };
    const line = { ...eurLine({ product_id: eurProduct, currency: 'PLN', unit_price: 0.01, total_price: 0.01, discounted_total: 0.01, base_discounted_total: 0 }) };
    const order = (base: number) => ({ payment_provider: 'stripe', product_id: eurProduct, customer_email: email, currency: 'PLN', session_id: sessionId(), fx: { ...pln, base_amount: base } });
    expect((await place(order(0), [line])).error).not.toBeNull();
  });
  it('refuses a converted order while foreign sales are off', async () => {
    expect((await place(eurOrder(), [eurLine()])).error).not.toBeNull();
  });
  it('places an order without fx exactly as before: no exchange fields and base fields on a line refused', async () => {
    const lines = [{ ...eurLine({ currency: 'PLN', unit_price: 99.99, total_price: 99.99, discounted_total: 99.99, vat_rate: 23, tax_behavior: 'inclusive' }), base_discounted_total: undefined }];
    const plain = { payment_provider: 'stripe', product_id: products[0], customer_email: email, currency: 'PLN' };
    for (const order of [{ ...plain, session_id: sessionId() }, { ...plain, session_id: sessionId(), fx: null }]) {
      const r = await place(order, lines);
      expect(r.error).toBeNull();
      const tx = await checked(await db.from('payment_transactions').select(`amount,currency,status,net_total,tax_total,${FX_COLUMNS}`).eq('id', r.data.transaction_id).single());
      expect(tx).toEqual({ amount: 9999, currency: 'PLN', status: 'pending', net_total: null, tax_total: null, base_currency: null, base_amount: null,
        fx_rate: null, fx_rate_mid: null, fx_margin_bps: null, fx_source: null, fx_rate_at: null });
      expect(await checked(await db.from('payment_line_items').select('discounted_total,base_discounted_total,base_net_amount').eq('transaction_id', r.data.transaction_id).single()))
        .toEqual({ discounted_total: 99.99, base_discounted_total: null, base_net_amount: null });
    }
    expect((await place({ ...plain, session_id: sessionId() }, [{ ...lines[0], base_discounted_total: 99.99 }])).error).not.toBeNull();
  });
});

describe('cart change of a converted order keeps the frozen rate', () => {
  it('refuses another rate and moves the base amount with the applied version', async () => {
    await setForeignSales('convert');
    const order = eurOrder();
    const r = await place(order, [eurLine()]); expect(r.error).toBeNull();
    const bump = { product_id: products[1], item_type: 'order_bump', order_bump_id: bumpId, quantity: 1, unit_price: 22.99, total_price: 22.99,
      discounted_total: 22.99, base_discounted_total: 100.04, currency: 'EUR', product_name: 'Extra' };
    const otherRate = await checked(await db.rpc('begin_pending_order_update', { p_order: { ...order, fx: { ...FX, fx_rate: 0.23004162, fx_rate_mid: 0.225531, base_amount: 19990 } }, p_lines: [eurLine(), bump] }));
    expect(otherRate).toMatchObject({ success: false, error: 'order_not_replaceable' });
    // 45.98 EUR / 0.2298162 = 200.0729 PLN
    const same = await checked(await db.rpc('begin_pending_order_update', { p_order: { ...order, fx: { ...FX, base_amount: 20007 } }, p_lines: [eurLine(), bump] }));
    expect(same).toMatchObject({ success: true, version: 2, amount: 4598 });
    expect(await checked(await db.rpc('finish_pending_order_update', { p_session_id: order.session_id, p_version: 2, p_confirmed: true }))).toMatchObject({ success: true });
    expect(await checked(await db.from('payment_transactions').select('amount,base_amount,fx_rate').eq('id', r.data.transaction_id).single()))
      .toEqual({ amount: 4598, base_amount: 20007, fx_rate: 0.2298162 });
    expect(await checked(await db.from('payment_line_items').select('base_discounted_total').eq('transaction_id', r.data.transaction_id).eq('item_type', 'order_bump').single()))
      .toEqual({ base_discounted_total: 100.04 });
  });
});

describe('_reserve_coupon with a base currency', () => {
  async function coupon(currency: string, discount_type = 'fixed', discount_value = 20) {
    const id = (await checked(await db.from('coupons').insert({ code: `FX_${crypto.randomUUID().slice(0, 8)}`, discount_type, discount_value, currency }).select('id').single())).id;
    coupons.push(id); return id as string;
  }
  const reserve = (id: string, currency: string, base?: string) => db.rpc('_reserve_coupon', {
    coupon_id_param: id, product_id_param: products[0], customer_email_param: email, currency_param: currency, reserve_param: false,
    ...(base === undefined ? {} : { base_currency_param: base }),
  });
  it('accepts a PLN amount coupon on an EUR order with PLN as the base currency', async () => {
    for (const type of ['fixed', 'set_price']) {
      const id = await coupon('PLN', type);
      expect(await checked(await reserve(id, 'EUR', 'PLN'))).toMatchObject({ valid: true, id });
      expect(await checked(await reserve(id, 'EUR'))).toEqual({ valid: false, error: 'Code invalid for this currency' });
      expect(await checked(await reserve(id, 'EUR', null as unknown as string))).toEqual({ valid: false, error: 'Code invalid for this currency' });
    }
  });
  it('keeps a coupon in a foreign currency for purchases in that currency only', async () => {
    const id = await coupon('EUR');
    expect(await checked(await reserve(id, 'EUR', 'PLN'))).toMatchObject({ valid: true });
    expect(await checked(await reserve(id, 'PLN'))).toEqual({ valid: false, error: 'Code invalid for this currency' });
    expect(await checked(await reserve(id, 'USD', 'PLN'))).toEqual({ valid: false, error: 'Code invalid for this currency' });
  });
  it('redeems a PLN coupon of a converted order whose reservation expired', async () => {
    await setForeignSales('convert');
    const id = await coupon('PLN');
    // 20 PLN at 0.2298162 = 4.60 EUR off 22.99 EUR.
    const r = await place(eurOrder({ coupon_id: id, fx: { ...FX, base_amount: 8003 } }),
      [eurLine({ discounted_total: 18.39, base_discounted_total: 80.02 })]);
    expect(r.error).toBeNull();
    expect((await db.rpc('_redeem_coupon_for_order', { coupon_id_param: id, current_user_id: null, existing_user_id: null,
      customer_email_param: email, transaction_id_var: r.data.transaction_id })).error).toBeNull();
    expect(await checked(await db.from('coupon_redemptions').select('coupon_id').eq('transaction_id', r.data.transaction_id))).toHaveLength(1);
    const tx = await checked(await db.from('payment_transactions').select('metadata').eq('id', r.data.transaction_id).single());
    expect(tx.metadata).not.toHaveProperty('coupon_not_redeemed');
  });
});

describe('release migration', () => {
  it('runs again as a whole, in one transaction like the updater, without changing data an admin set', async () => {
    await checked(await db.from('sales_currencies').update({ enabled: false, margin_bps: 50 }).eq('currency', 'EUR'));
    await checked(await db.from('sales_currency_countries').delete().eq('country', 'AT'));
    await checked(await db.from('shop_config').update({ fx_margin_bps: 300 }).eq('id', snapshot.shop.id as string));
    // Check the previous release inside the transaction so later tests keep the current checkout functions.
    const result = execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-XqAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
      input: `BEGIN;
        ${readFileSync(migrationFile, 'utf8')}
        SELECT json_build_array(
          (SELECT enabled FROM public.sales_currencies WHERE currency='EUR'),
          (SELECT margin_bps FROM public.sales_currencies WHERE currency='EUR'),
          (SELECT count(*) FROM public.sales_currency_countries WHERE country='AT'),
          (SELECT fx_margin_bps FROM public.shop_config),
          (SELECT array_agg(currency ORDER BY currency) FROM public.sales_currencies
            WHERE currency IN ('${seededCurrencies.join("','")}')));
        ROLLBACK;`,
      encoding: 'utf8',
    });
    expect(JSON.parse(result.trim().split('\n').at(-1)!)).toEqual([false, 50, 0, 300, seededCurrencies]);
  });
});

vi.mock('@/lib/fx/provider', () => ({ providerRates: async () => null }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

it('saves through the admin session only, with validated margin and one audit entry', async () => {
  const { createClient: session } = await import('@/lib/supabase/server');
  const { saveForeignSales, getForeignSales } = await import('@/lib/fx/actions');
  const input = { foreign_sales_mode: 'convert', fx_margin_bps: 250, fx_rounding_enabled: false,
    currencies: [{ currency: 'EUR', enabled: false }] };
  vi.mocked(session).mockResolvedValue(buyer.client);
  expect(await saveForeignSales(input)).toMatchObject({ success: false, errorCode: 'FORBIDDEN' });
  expect(await getForeignSales()).toMatchObject({ success: false, errorCode: 'FORBIDDEN' });
  const overrides = { rate_mode: 'fixed', fixed_rate: 0.23, fixed_rate_base: 'PLN', margin_bps: 0, rounding_enabled: false };
  await checked(await db.from('sales_currencies').update(overrides).eq('currency', 'EUR'));
  await checked(await db.from('sales_currency_countries').upsert({ country: 'DE', currency: 'EUR' }));
  const countries = await checked(await db.from('sales_currency_countries').select('*').order('country'));
  const actor = await signedInUser('settings-admin', true);
  vi.mocked(session).mockResolvedValue(actor.client);
  expect(await saveForeignSales({ ...input, fx_margin_bps: 1001 })).toMatchObject({ success: false, errorCode: 'invalidMargin' });
  expect(await saveForeignSales(input)).toMatchObject({ success: true });
  const audit = await checked(await db.from('audit_log').select('new_values').eq('performed_by', actor.id));
  expect(audit).toMatchObject([{ new_values: { action: 'foreign_sales_settings_updated' } }]);
  expect(await checked(await db.from('sales_currencies').select('enabled').eq('currency', 'EUR').single())).toEqual({ enabled: false });
  expect(await checked(await db.from('sales_currencies').select('*').eq('currency', 'EUR').single())).toMatchObject(overrides);
  expect(await checked(await db.from('sales_currency_countries').select('*').order('country'))).toEqual(countries);
  expect((await import('next/cache')).revalidateTag).toHaveBeenCalledWith('shop-config', { expire: 0 });
  const preview = (await getForeignSales()).data;
  expect(preview?.currencies.filter(c => !c.enabled).slice(0, 3).map(c => c.currency)).toEqual(['CZK', 'CHF', 'SEK']);
  expect(preview).toMatchObject({ foreign_sales_mode: 'convert', fx_margin_bps: 250, fx_rounding_enabled: false });
});
