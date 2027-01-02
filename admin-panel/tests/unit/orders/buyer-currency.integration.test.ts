/** POST through the real pricing, reservation, placement, cart version and completion RPCs. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/create-payment-intent/route';
import { paidPurchase } from '@/lib/payment/paid-purchase';
import { createAdminClient } from '@/lib/supabase/admin';
import { ProductValidationService } from '@/lib/services/product-validation';
import recorded from '../../fixtures/stripe/checkout_completed_receiver.json';

const sessions = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), retrieve: vi.fn(), expire: vi.fn() }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({ checkout: { sessions } }) }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({ tax_mode: 'local', automatic_tax: { enabled: false } }) }));
vi.mock('@/lib/stripe/tax-rate-manager', () => ({ getOrCreateStripeTaxRate: async () => 'txr_local' }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true,
  getRateLimitIdentifier: async () => 'test', checkRateLimitForIdentifier: async () => true }));
vi.mock('@/lib/integrations/internal-secrets', () => ({ getDecryptedCurrencyConfigInternal: async () => ({ provider: 'ecb' }) }));
vi.mock('@/lib/attribution/store', () => ({ ATTRIBUTION_REF_KEY: 'sf_attr_ref', attributionRequestContext: vi.fn(), storeCheckoutAttribution: vi.fn() }));

const db = createAdminClient();
const sessionId = () => 'cs_test_' + crypto.randomUUID().replaceAll('-', '');
const stub = () => spawn(process.execPath, ['scripts/fx-rate-stub-server.mjs'], {
  env: { ...process.env, FX_STUB_PORT: '0', FX_STUB_DATE: new Date().toISOString(), FX_STUB_STATUS: '200' },
});
let provider: ReturnType<typeof stub>;
const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
const [main, extra, other] = ids;
const email = main + '@example.com';
const codes: string[] = [];
const shop = () => db.from('shop_config').select('id,foreign_sales_mode,fx_margin_bps,fx_rounding_enabled,default_currency').single().throwOnError();
const currencies = () => db.from('sales_currencies').select('*').in('currency', ['EUR', 'JPY', 'CHF', 'USD']).throwOnError();
let original: Awaited<ReturnType<typeof shop>>['data'];
let rows: Awaited<ReturnType<typeof currencies>>['data'];
type Item = { price_data: { unit_amount: number; currency: string } };
const sum = (items: Item[]) => items.reduce((a, b) => a + b.price_data.unit_amount, 0);

beforeAll(async () => {
  provider = stub();
  const [line] = await once(provider.stdout, 'data');
  vi.stubEnv('CURRENCY_ECB_BASE_URL', String(line).match(/http:\/\/127\.0\.0\.1:\d+/)![0] + '/v1');
});
beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(ProductValidationService, 'validateEmail').mockResolvedValue(true);
  sessions.create.mockImplementation(async params => {
    const id = sessionId();
    return { ...recorded.data.object, ...params, id, client_secret: id + '_secret_x', status: 'open', payment_status: 'unpaid',
      payment_intent: null, expires_at: Math.floor(Date.now() / 1000) + 3600, currency: params.line_items[0].price_data.currency };
  });
  sessions.retrieve.mockImplementation(() => sessions.create.mock.results[0].value);
  sessions.update.mockImplementation(async (_, params) => ({ metadata: params.metadata, amount_subtotal: sum(params.line_items) }));
  original = (await shop()).data;
  rows = (await currencies()).data;
  await db.from('shop_config').update({ foreign_sales_mode: 'convert', fx_margin_bps: 200, fx_rounding_enabled: true,
    default_currency: 'PLN' }).eq('id', original.id).throwOnError();
  await db.from('sales_currencies').update({ enabled: true, rate_mode: 'auto', fixed_rate: null, fixed_rate_base: null,
    margin_bps: null, rounding_enabled: null }).in('currency', ['EUR', 'JPY', 'CHF']).throwOnError();
  await db.from('sales_currencies').update({ enabled: false }).eq('currency', 'USD').throwOnError();
  await db.from('sales_currencies').update({ rate_mode: 'fixed', fixed_rate: 0.22531, fixed_rate_base: 'PLN' })
    .eq('currency', 'EUR').throwOnError();
  await db.from('products').insert(ids.map(id => ({ id, name: id, slug: id, price: 99.99, currency: 'PLN',
    is_active: true, vat_exempt: true, price_includes_vat: true }))).throwOnError();
  await db.from('order_bumps').insert([extra, other].map((id, i) => ({ main_product_id: main, bump_product_id: id,
    bump_title: id, bump_price: i ? 29.99 : 30, is_active: true }))).throwOnError();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.from('shop_config').update(original).eq('id', original.id).throwOnError();
  await db.from('sales_currencies').upsert(rows).throwOnError();
  await db.from('guest_purchases').delete().in('product_id', ids).throwOnError();
  await db.from('payment_transactions').delete().in('product_id', ids).throwOnError();
  if (codes.length) await db.from('coupons').delete().in('code', codes.splice(0)).throwOnError();
  await db.from('order_bumps').delete().eq('main_product_id', main).throwOnError();
  await db.from('products').delete().in('id', ids).throwOnError();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  provider.kill();
  await once(provider, 'exit');
});
function request(fields: object) {
  return POST(new NextRequest('http://localhost/api/create-payment-intent', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-ipcountry': 'DE' },
    body: JSON.stringify({ productId: main, email, ...fields }),
  }));
}
async function open(fields: object) {
  const response = await request(fields);
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(200);
  const tx = (await db.from('payment_transactions').select('*,payment_line_items(*)')
    .eq('session_id', body.checkoutSessionId).single().throwOnError()).data;
  return { tx, body, clientSecret: body.clientSecret, bindingToken: body.bindingToken };
}
async function coupon(discount_type: string, discount_value: number) {
  const code = 'FX' + crypto.randomUUID().replaceAll('-', '').toUpperCase();
  codes.push(code);
  await db.from('coupons').insert({ code, discount_type, discount_value,
    currency: discount_type === 'percentage' ? null : 'PLN', exclude_order_bumps: false }).throwOnError();
  return code;
}
it('charges the product currency for DE without an explicit choice', async () => {
  const { tx } = await open({});
  expect(tx).toMatchObject({ currency: 'PLN', amount: 9999, base_amount: null, fx_rate: null });
  expect(sessions.create.mock.calls[0][0].line_items[0].price_data).toMatchObject({ currency: 'pln', unit_amount: 9999 });
});
it('charges only the server quote, saves base totals and completes with guest access', async () => {
  const { tx } = await open({ currency: 'EUR', rate: 1, amount: 1, fx: { fx_rate: 1 } });
  expect(tx).toMatchObject({ currency: 'EUR', amount: 2299, pricing_snapshot_version: 1, base_currency: 'PLN',
    base_amount: 10004, fx_rate: 0.2298162, fx_rate_mid: 0.22531, fx_margin_bps: 200, fx_source: 'fixed',
    payment_line_items: [{ unit_price: 22.99, discounted_total: 22.99, base_discounted_total: 100.04 }] });
  expect(sessions.create.mock.calls[0][0]).toMatchObject({ adaptive_pricing: { enabled: false },
    line_items: [{ price_data: { currency: 'eur', unit_amount: 2299 } }] });
  const { data } = await db.rpc('process_stripe_payment_completion_with_bump', { session_id_param: tx.session_id!,
    product_id_param: main, customer_email_param: email, amount_total: 2299, currency_param: 'EUR' }).throwOnError();
  expect(data).toMatchObject({ success: true, pricing_source: 'snapshot' });
  expect((await db.from('guest_purchases').select('product_id').eq('transaction_id', tx.id)).data).toEqual([{ product_id: main }]);
});
it('reads the money of the stored order for the purchase event, in the currency it was charged in', async () => {
  const eur = await open({ currency: 'EUR', bumpProductIds: [extra], couponCode: await coupon('percentage', 10) });
  expect(eur.tx.amount).toBe(2699);
  expect(await paidPurchase(db, { sessionId: eur.tx.session_id! }, {})).toEqual({ value: 26.99, currency: 'EUR', eventRef: eur.tx.session_id });
  const jpy = await open({ currency: 'JPY' });
  expect(await paidPurchase(db, { sessionId: jpy.tx.session_id! }, {})).toMatchObject({ value: jpy.tx.amount, currency: 'JPY' });
  await db.from('payment_transactions').update({ stripe_payment_intent_id: 'pi_' + main.replaceAll('-', '') }).eq('id', eur.tx.id).throwOnError();
  expect(await paidPurchase(db, { paymentIntentId: 'pi_' + main.replaceAll('-', '') }, {})).toMatchObject({ value: 26.99, eventRef: eur.tx.session_id });
  const pln = await open({ currency: 'PLN' });
  expect(await paidPurchase(db, { sessionId: pln.tx.session_id! }, {})).toMatchObject({ value: 99.99, currency: 'PLN' });
  expect(await paidPurchase(db, { sessionId: 'cs_test_unknown' }, {})).toBeUndefined();
});
it('refuses a EUR payment without a saved quote', async () => {
  const session = sessionId();
  const args = { session_id_param: session, product_id_param: main, customer_email_param: email, amount_total: 2299, currency_param: 'EUR' };
  const result = await db.rpc('process_stripe_payment_completion_with_bump', args);
  expect(result.error?.message ?? JSON.stringify(result.data)).toMatch(/Currency mismatch/i);
  expect((await db.rpc('process_stripe_payment_completion_with_bump', { ...args, allow_inactive_product_param: true })).data)
    .toMatchObject({ success: false, reconciliation_reason: 'currency_changed' });
  expect((await db.from('guest_purchases').select('id').eq('session_id', session)).data).toEqual([]);
});
it.each([['fixed', 20, 1839], ['set_price', 30, 700], ['percentage', 10, 2069]] as const)(
  'applies %s after conversion', async (kind, value, total) => {
    const { tx } = await open({ currency: 'EUR', couponCode: await coupon(kind, value) });
    expect(tx.amount).toBe(total);
    expect(sum(sessions.create.mock.calls[0][0].line_items)).toBe(total);
  });
it.each([['EUR', 7052, 100], ['JPY', 11705, 1]] as const)('prices three units and two extras in %s with a percentage coupon', async (currency, total, factor) => {
  await db.from('products').update({ checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 5, mode: 'checkout' }] } })
    .eq('id', main).throwOnError();
  const { tx } = await open({ currency, quantity: 3, bumpProductIds: [extra, other], couponCode: await coupon('percentage', 15) });
  const items: Item[] = sessions.create.mock.calls[0][0].line_items;
  expect(items.map(i => i.price_data.currency)).toEqual(Array(3).fill(currency.toLowerCase()));
  expect(sum(items)).toBe(total);
  expect(tx.amount).toBe(total);
  expect(tx.payment_line_items.reduce((n, l) => n + Math.round(l.discounted_total! * factor), 0)).toBe(total);
  for (const l of tx.payment_line_items) expect(l.base_discounted_total).toBe(Math.round(l.discounted_total! * 100 / tx.fx_rate!) / 100);
});
it('keeps the original rate and margin for a cart change and replaces the session for PLN', async () => {
  const first = await open({ currency: 'EUR' });
  await db.from('sales_currencies').update({ fixed_rate: 0.3, margin_bps: 500 }).eq('currency', 'EUR').throwOnError();
  const next = await open({ currency: 'EUR', clientSecret: first.clientSecret, bindingToken: first.bindingToken, bumpProductIds: [extra] });
  expect(next.tx).toMatchObject({ id: first.tx.id, fx_rate: 0.2298162, fx_margin_bps: 200, fx_rate_at: first.tx.fx_rate_at,
    amount: 2999, base_amount: Math.round(2999 / 0.2298162) });
  expect(sum(sessions.update.mock.calls[0][1].line_items)).toBe(2999);
  const last = await open({ currency: 'PLN', clientSecret: first.clientSecret, bindingToken: first.bindingToken });
  expect(last.tx.id).not.toBe(first.tx.id);
  expect(last.tx.currency).toBe('PLN');
  expect(sessions.expire).toHaveBeenCalledWith(first.tx.session_id);
  expect(sessions.update).toHaveBeenCalledTimes(1);
});
it('rounds a PWYW minimum up to cents and accepts the chosen amount in EUR', async () => {
  await db.from('products').update({ allow_custom_price: true, custom_price_min: 30 }).eq('id', main).throwOnError();
  const denied = await request({ currency: 'EUR', customAmount: 6.89 });
  expect(denied.status).toBe(400);
  expect(await denied.json()).toMatchObject({ code: 'INVALID_CUSTOM_AMOUNT' });
  expect((await open({ currency: 'EUR', customAmount: 6.90 })).tx.amount).toBe(690);
});
it('checks the Stripe minimum in EUR', async () => {
  await db.from('products').update({ price: 2 }).eq('id', main).throwOnError();
  const result = await request({ currency: 'EUR' });
  expect(result.status).toBe(422);
  expect(await result.json()).toMatchObject({ code: 'AMOUNT_BELOW_MINIMUM' });
});
it.each(['USD', 'XYZ', 'CHF', 'EU', null])('refuses a disabled, unknown or unquoted choice %s', async currency => {
  const response = await request({ currency });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'CURRENCY_UNAVAILABLE' });
  expect(sessions.create).not.toHaveBeenCalled();
});
it('refuses EUR with conversion switched off', async () => {
  await db.from('shop_config').update({ foreign_sales_mode: 'off' }).eq('id', original.id).throwOnError();
  const response = await request({ currency: 'EUR' });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 'CURRENCY_UNAVAILABLE' });
});

it('checks PWYW before holding the coupon', async () => {
  await db.from('products').update({ allow_custom_price: true, custom_price_min: 30 }).eq('id', main).throwOnError();
  const couponCode = await coupon('percentage', 10);
  const response = await request({ currency: 'EUR', couponCode, customAmount: 6.89 });
  expect(response.status).toBe(400);
  expect((await db.from('coupon_reservations').select('coupon_id').eq('customer_email', email)).data).toEqual([]);
});
it('uses a fresh quote for a replacement after an unsuccessful cart update', async () => {
  const first = await open({ currency: 'EUR' });
  sessions.update.mockRejectedValueOnce(new Error('Update unavailable'));
  await db.from('sales_currencies').update({ fixed_rate: 0.3, margin_bps: 500 }).eq('currency', 'EUR').throwOnError();
  const next = await open({ currency: 'EUR', clientSecret: first.clientSecret, bindingToken: first.bindingToken });
  expect(next.tx.id).not.toBe(first.tx.id);
  expect(next.tx).toMatchObject({ fx_rate: 0.315, fx_margin_bps: 500, amount: 3199 });
});
it('uses the active sale price of a bundle and includes local exclusive VAT in the order base amount', async () => {
  await db.from('products').update({ is_bundle: true, sale_price: 30, sale_price_until: new Date(Date.now() + 86400000).toISOString(),
    vat_rate: 23, vat_exempt: false, price_includes_vat: false }).eq('id', main).throwOnError();
  const { tx } = await open({ currency: 'EUR' });
  expect(tx).toMatchObject({ amount: 861, base_amount: Math.round(861 / 0.2298162),
    payment_line_items: [{ unit_price: 7, base_discounted_total: Math.round(700 / 0.2298162) / 100 }] });
});
it('refuses a converted paid price that rounds to zero', async () => {
  await db.from('sales_currencies').update({ fixed_rate: 0.00001 }).eq('currency', 'EUR').throwOnError();
  const response = await request({ currency: 'EUR' });
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ code: 'AMOUNT_BELOW_MINIMUM' });
  expect(sessions.create).not.toHaveBeenCalled();
});

it.each(['PLN', 'EUR', 'JPY'])('asks a guest to sign in for a coupon equal to the price in %s', async currency => {
  const response = await request({ currency, couponCode: await coupon('fixed', 99.99) });
  expect(response.status).toBe(401);
  expect(sessions.create).not.toHaveBeenCalled();
});
it('returns the saved amounts and rate for a new and an updated session', async () => {
  const couponCode = await coupon('fixed', 20);
  const first = await open({ currency: 'EUR', couponCode });
  const quote = { currency: 'EUR', fxRate: 0.2298162, fxRounding: true, minimumApplied: false };
  expect(first.body).toMatchObject({ ...quote, amount: 1839, discount: 460, items: [{ productId: main, listAmount: 2299, amount: 1839 }] });
  expect(Date.parse(first.body.fxRateAt)).toBe(Date.parse(first.tx.fx_rate_at!));
  expect(first.body).not.toHaveProperty('fxMarginBps');
  expect(first.tx.metadata).toMatchObject({ coupon_discount: '4.6EUR' });
  const next = await open({ currency: 'EUR', couponCode, bumpProductIds: [extra], clientSecret: first.clientSecret, bindingToken: first.bindingToken });
  expect(next.body).toMatchObject({ ...quote, amount: 2539, discount: 460 });
  expect(next.body.items.map((item: { listAmount: number }) => item.listAmount)).toEqual([2299, 700]);
  expect(next.body.items.reduce((total: number, item: { amount: number }) => total + item.amount, 0)).toBe(2539);
});
it('returns product currency amounts without a rate, including local VAT', async () => {
  await db.from('products').update({ vat_rate: 23, vat_exempt: false, price_includes_vat: false }).eq('id', main).throwOnError();
  const { body } = await open({});
  expect(body).toMatchObject({ currency: 'PLN', amount: 12299, discount: 0, minimumApplied: false, items: [{ productId: main, listAmount: 9999, amount: 9999 }] });
  expect(body.fxRate).toBeUndefined();
});
it('keeps price endings of an open session after the setting changes', async () => {
  const first = await open({ currency: 'EUR' });
  await db.from('shop_config').update({ fx_rounding_enabled: false }).eq('id', original.id).throwOnError();
  const next = await open({ currency: 'EUR', bumpProductIds: [extra], clientSecret: first.clientSecret, bindingToken: first.bindingToken });
  expect(next.tx).toMatchObject({ id: first.tx.id, amount: 2999 });
  expect(next.body.fxRounding).toBe(true);
  expect((await open({ currency: 'EUR' })).tx.amount).toBe(2298);
});
it('replaces an open session that has no saved rate with a freshly priced one', async () => {
  await db.from('products').update({ currency: 'EUR', price: 22.99 }).eq('id', main).throwOnError();
  const first = await open({});
  expect(first.tx).toMatchObject({ currency: 'EUR', fx_rate: null });
  await db.from('products').update({ currency: 'PLN', price: 99.99 }).eq('id', main).throwOnError();
  const next = await open({ currency: 'EUR', clientSecret: first.clientSecret, bindingToken: first.bindingToken });
  expect(next.tx.id).not.toBe(first.tx.id);
  expect(next.tx).toMatchObject({ amount: 2299, fx_rate: 0.2298162 });
  expect(sessions.expire).toHaveBeenCalledWith(first.tx.session_id);
});

it('charges the shop currency for a product priced in another one', async () => {
  await db.from('products').update({ currency: 'EUR', price: 22.99 }).eq('id', main).throwOnError();
  const { tx } = await open({ currency: 'PLN' });
  expect(tx).toMatchObject({ currency: 'PLN', base_currency: 'EUR' });
});
it('places a payable order for a percentage just below the full price', async () => {
  await db.from('products').update({ price: 20 }).eq('id', main).throwOnError();
  const { tx } = await open({ currency: 'EUR', couponCode: await coupon('percentage', 99.9) });
  expect(tx).toMatchObject({ currency: 'EUR', amount: 50, payment_line_items: [{ discounted_total: 0.5 }] });
});
