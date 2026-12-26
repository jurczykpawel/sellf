/**
 * A converted order after payment (C5): the base value of the amount really paid, the purchase, refund and dispute
 * events, and dashboard totals that do not move with today's rate.
 * @see supabase/migrations/20261225090000_release_2026_12_7.sql ("C5: after payment")
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { db, paidOrder, sinks, type Quote } from '../payment/paid-order-fixture';

const at = new Date(Date.now() - 3600_000).toISOString();
const rate = { base_currency: 'PLN', fx_rate_mid: 0.22531, fx_margin_bps: 200, fx_rate: 0.2298162, fx_source: 'fixed', fx_rate_at: at };
const EUR: Quote = { currency: 'EUR', amount: 2299, fx: { ...rate, base_amount: 10004 } };
const EUR_TAX: Quote = { ...EUR, gross: 2828 };
const JPY: Quote = { currency: 'JPY', amount: 4080,
  fx: { ...rate, fx_rate_mid: 40, fx_rate: 40.8, base_amount: 10000 } };
const EXCHANGE = { baseCurrency: 'PLN', exchangeRate: '0.2298162', exchangeRateMid: '0.22531',
  exchangeMarginBps: 200, exchangeRateSource: 'fixed', exchangeRateAt: at };

let settings: { id: string; foreign_sales_mode: string; fx_margin_bps: number; default_currency: string | null };
let currencies: Record<string, unknown>[];
beforeEach(async () => {
  settings = (await db.from('shop_config').select('id,foreign_sales_mode,fx_margin_bps,default_currency').single().throwOnError()).data;
  currencies = (await db.from('sales_currencies').select('*').in('currency', ['EUR', 'JPY']).throwOnError()).data!;
  await db.from('shop_config').update({ foreign_sales_mode: 'convert', fx_margin_bps: 200, default_currency: 'PLN' }).eq('id', settings.id).throwOnError();
  for (const [currency, mid] of [['EUR', 0.22531], ['JPY', 40]] as const) await db.from('sales_currencies')
    .update({ enabled: true, margin_bps: null, rate_mode: 'fixed', fixed_rate: mid, fixed_rate_base: 'PLN' }).eq('currency', currency).throwOnError();
});
afterEach(async () => {
  const { id, ...shop } = settings;
  await db.from('shop_config').update(shop).eq('id', id).throwOnError();
  await db.from('sales_currencies').upsert(currencies as never).throwOnError();
});

const saved = async (id: string) => (await db.from('payment_transactions')
  .select('status,amount,currency,base_amount,updated_at').eq('id', id).single().throwOnError()).data!;
/** The bodies handed to the dispatcher (the fixture replaces the network send). */
const sent = (endpoint: string, event: string) => vi.mocked(WebhookDispatcher.dispatch).mock.calls
  .filter(([target, name]) => target.id === endpoint && name === event).map(call => (call[2] as { data: Record<string, any> }).data);

it.each([['without', EUR, 2299, 10004], ['with', EUR_TAX, 2828, 12305]] as const)(
  'saves the base value of the amount paid %s added tax, once', async (_, quote, paid, base) => {
    const order = await paidOrder(quote);
    expect(await order.webhook()).toBe(200);
    const first = await saved(order.id);
    expect(first).toMatchObject({ status: 'completed', currency: 'EUR', amount: paid, base_amount: base });
    expect(await order.webhook()).toBe(200);
    expect((await order.verify()).access_granted).toBeDefined();
    expect(await saved(order.id)).toEqual(first);
    const [purchase, ...more] = sent(order.endpoint, 'purchase.completed');
    expect(more).toEqual([]);
    expect(purchase.order).toMatchObject({ amount: paid, grossTotal: paid, currency: 'EUR', baseAmount: base, ...EXCHANGE });
  });

it('keeps the exchange fields empty for a product currency order', async () => {
  const order = await paidOrder();
  expect(await order.webhook()).toBe(200);
  const [purchase] = sent(order.endpoint, 'purchase.completed');
  expect(purchase.order).toMatchObject({ amount: 10000, currency: 'PLN', baseAmount: null, baseCurrency: null,
    exchangeRate: null, exchangeRateMid: null, exchangeMarginBps: null, exchangeRateSource: null, exchangeRateAt: null });
});

function refundEvent(order: Awaited<ReturnType<typeof paidOrder>>, amount: number, total: number) {
  const refund = { id: `re_${crypto.randomUUID().replaceAll('-', '')}`, object: 'refund', amount, currency: 'eur',
    status: 'succeeded', payment_intent: order.pi.id, charge: 'ch_' + order.pi.id, created: Math.floor(Date.now() / 1000) - 5, metadata: {} };
  const charge = { id: refund.charge, object: 'charge', payment_intent: order.pi.id, amount: 2299, amount_refunded: total,
    refunded: total === 2299, currency: 'eur', created: refund.created, refunds: { data: [refund] } };
  sinks.charge.mockResolvedValue(charge);
  sinks.refunds.mockResolvedValue({ data: [refund] });
  return order.post('charge.refunded', charge);
}

it.each([['one full refund', [2299]], ['two partial refunds', [700, 1599]]] as const)(
  'reports the order base value on %s', async (_, parts) => {
    const order = await paidOrder(EUR);
    expect(await order.webhook()).toBe(200);
    let total = 0;
    for (const amount of parts) expect(await refundEvent(order, amount, total += amount)).toBe(200);
    const events = sent(order.endpoint, 'refund.issued');
    expect(events).toHaveLength(parts.length);
    for (const event of events) expect(event.payment).toMatchObject({ amount: 2299, currency: 'EUR', baseAmount: 10004, ...EXCHANGE });
    expect(events.map(event => event.refund.amount)).toEqual([...parts]);
  });

it('reports the base value on a dispute', async () => {
  const order = await paidOrder(EUR);
  expect(await order.webhook()).toBe(200);
  const charge = { id: 'ch_' + order.pi.id, object: 'charge', payment_intent: order.pi.id, amount: 2299, amount_refunded: 0,
    currency: 'eur', created: Math.floor(Date.now() / 1000) - 5 };
  const dispute = { id: 'dp_' + order.pi.id, object: 'dispute', charge: charge.id, payment_intent: order.pi.id, amount: 2299,
    currency: 'eur', status: 'needs_response', reason: 'fraudulent', created: charge.created, is_charge_refundable: false };
  sinks.charge.mockResolvedValue(charge);
  sinks.dispute.mockResolvedValue(dispute);
  expect(await order.post('charge.dispute.created', dispute)).toBe(200);
  const [event] = sent(order.endpoint, 'dispute.created');
  expect(event.payment).toMatchObject({ baseAmount: 10004, ...EXCHANGE });
});

it.each([['EUR', EUR], ['JPY, a currency without cents', JPY]] as const)(
  'counts a converted %s order in the dashboard by its base value, whatever the rate is today', async (_, quote) => {
    const order = await paidOrder(quote);
    expect(await order.webhook()).toBe(200);
    const email = `c5-admin-${crypto.randomUUID()}@example.com`, password = 'C5-test-password-123!';
    const id = (await db.auth.admin.createUser({ email, password, email_confirm: true })).data.user!.id;
    const admin = createClient(process.env.SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    try {
      await db.from('admin_users').insert({ user_id: id }).throwOnError();
      await admin.auth.signInWithPassword({ email, password });
      const product = (await db.from('payment_transactions').select('product_id').eq('id', order.id).single().throwOnError()).data!.product_id!;
      const read = async () => {
        const { data: groups } = await admin.rpc('get_revenue_groups', { p_product_id: product, p_include_test: true }).throwOnError();
        const { data: detail } = await admin.rpc('get_detailed_revenue_stats', { p_product_id: product, p_include_test: true }).throwOnError();
        const { data: chart } = await admin.rpc('get_sales_chart_data', { p_product_id: product, p_include_test: true,
          p_start_date: new Date(Date.now() - 86400_000).toISOString(), p_end_date: new Date(Date.now() + 60_000).toISOString() }).throwOnError();
        const { data: hourly } = await admin.rpc('get_hourly_revenue_stats', { p_product_id: product, p_include_test: true }).throwOnError();
        return { groups, detail, chart: chart!.map((row: any) => row.amount_by_currency),
          hourly: hourly!.filter((row: any) => row.orders).map((row: any) => row.amount_by_currency) };
      };
      const base = quote.fx.base_amount;
      const first = await read();
      expect(first.groups).toMatchObject([{ currency: 'PLN', amount: base, refunded_amount: 0 }]);
      expect(first.detail).toMatchObject({ totalRevenue: { PLN: base }, todayRevenue: { PLN: base } });
      expect([first.chart, first.hourly]).toEqual([[{ PLN: base }], [{ PLN: base }]]);
      await db.from('sales_currencies').update({ fixed_rate: 9, fixed_rate_base: 'PLN', rate_mode: 'fixed' }).eq('currency', quote.currency).throwOnError();
      expect(await read()).toEqual(first);
      // A third of the order goes back: the dashboard takes the same share of the base value.
      const third = Math.round(quote.amount / 3), back = Math.round(base * third / quote.amount);
      await db.from('payment_transactions').update({ status: 'partially_refunded', refunded_amount: third }).eq('id', order.id).throwOnError();
      expect((await read()).groups).toMatchObject([{ amount: base - back, refunded_amount: back }]);
    } finally {
      await db.auth.admin.deleteUser(id);
    }
  });
