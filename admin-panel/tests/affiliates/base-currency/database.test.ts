/**
 * Commission of a converted order (C1 exchange fields) in the shop's base currency, against the disposable stack.
 * The partner keeps one balance and one payout threshold in the base currency: a fixed 20 zł rule pays 20 zł
 * for an EUR sale, a percentage rule takes its share of the line net converted with the order's own rate.
 * @see docs/agents/features/affiliates.md
 */
import { getTestDatabaseContainer } from '@/../tests/helpers/database-container';
import { getAffiliateTestConfig, resetAffiliateDatabase } from '../database';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { drainAffiliateWork } from '@/lib/affiliates/sync/worker';
import { persistTaxSnapshot, type OrderTaxSnapshot } from '@/lib/services/tax-snapshot';
import type { Database } from '@/types/database';

const state = vi.hoisted(() => ({ client: undefined as unknown }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => state.client }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({ checkout: { sessions: {
  list: async () => ({ data: [], has_more: false }),
  retrieve: async (id: string) => ({ id, created: 1767312000, livemode: false }),
} } }) }));

function sql(statement: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', '-c', statement], { encoding: 'utf8' }).trim();
}
const coupon = 'af000000-0000-4000-a000-000000000005';
const creatorMember = 'af000000-0000-4000-a000-000000000020';
const member = 'af000000-0000-4000-a000-000000000001';
const admin = 'dddddddd-0000-4000-a000-000000000000';
const products = { fixed: randomUUID(), percent: randomUUID(), creator: randomUUID(), eur: randomUUID(), huf: randomUUID() };
// 22,99 € gross with 23% VAT included: 18,69 € net. EUR/PLN mid 4.4383 (0.22531) plus the 2% margin.
const FX = `'PLN',10004,0.2298162,0.22531,200,'ecb',now()`;
const NET_EUR = 1869;
const NET_PLN = 8133; // round(1869 / 0.2298162)

type Order = { product: string; fx: boolean; net: number | null; coupon?: boolean; currency?: string; amount?: number };
function order(o: Order): string {
  const id = randomUUID();
  const currency = o.currency ?? 'EUR';
  const amount = o.amount ?? 2299;
  const price = amount / 100;
  sql(`INSERT INTO public.payment_transactions(id,product_id,customer_email,amount,currency,status,session_id,fulfillment_pending,
      base_currency,base_amount,fx_rate,fx_rate_mid,fx_margin_bps,fx_source,fx_rate_at)
    VALUES('${id}','${o.product}','base-buyer-${id}@example.test',${amount},'${currency}','completed','cs_test_${id.replaceAll('-', '')}',false,
      ${o.fx ? FX : 'NULL,NULL,NULL,NULL,NULL,NULL,NULL'});
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,discounted_total,currency,
      vat_rate,tax_behavior,base_discounted_total,net_amount)
    VALUES('${id}','${o.product}','main_product',1,${price},${price},${price},'${currency}',23,'inclusive',${o.fx ? '100.04' : 'NULL'},${o.net ?? 'NULL'});
    ${o.coupon === false ? '' : `INSERT INTO public.coupon_redemptions(coupon_id,transaction_id,customer_email,discount_amount)
    VALUES('${coupon}','${id}','base-buyer-${id}@example.test',10);`}`);
  return id;
}
async function drain(): Promise<void> {
  expect(await drainAffiliateWork(100)).toMatchObject({ success: true, data: { failed: 0 } });
}
/** kind:currency:base:accrued of each commission of the order. */
function commissions(id: string): string[] {
  const rows = sql(`SELECT kind||':'||currency||':'||base_minor||':'||accrued_minor FROM public.affiliate_commissions WHERE payment_id='${id}' ORDER BY kind,id`);
  return rows ? rows.split('\n') : [];
}
/** kind:amount:currency of each ledger entry of the order, oldest first. */
function ledger(id: string): string[] {
  const rows = sql(`SELECT l.kind||':'||l.amount_minor||':'||l.currency FROM public.affiliate_ledger l
    JOIN public.affiliate_commissions c ON c.id=l.commission_id WHERE c.payment_id='${id}' ORDER BY l.created_at,l.id`);
  return rows ? rows.split('\n') : [];
}
function service(): SupabaseClient<Database> { return state.client as SupabaseClient<Database>; }
type Checkout = { product: string; currency: string; price: number; vat: boolean; mid: number; rate: number; base: [string, number, number] };
/** A converted checkout as the shop places it: place_order with the exchange fields (base currency, line total, order total). */
async function checkout(c: Checkout): Promise<string> {
  const email = `base-checkout-${randomUUID()}@example.test`;
  const fx = { base_currency: c.base[0], base_amount: c.base[2], fx_rate: c.rate, fx_rate_mid: c.mid, fx_margin_bps: 200, fx_source: 'ecb', fx_rate_at: new Date().toISOString() };
  const line = { product_id: c.product, item_type: 'main_product', quantity: 1, unit_price: c.price, total_price: c.price, discounted_total: c.price,
    currency: c.currency, product_name: 'Base checkout', base_discounted_total: c.base[1], ...(c.vat ? { vat_rate: 23, tax_behavior: 'inclusive' } : {}) };
  const { data, error } = await service().rpc('place_order', { p_order: { payment_provider: 'stripe', product_id: c.product, customer_email: email,
    currency: c.currency, session_id: `cs_test_${randomUUID().replaceAll('-', '')}`, livemode: false, fx }, p_lines: [line] });
  expect(error).toBeNull();
  return (data as { transaction_id: string }).transaction_id;
}
/** Payment completion: the order is paid, the tax snapshot writes the line net and tax, the partner coupon is redeemed. */
async function complete(id: string, net: number, tax: number): Promise<void> {
  sql(`UPDATE public.payment_transactions SET status='completed',paid_at=now() WHERE id='${id}'`);
  const tx = sql(`SELECT product_id||' '||currency||' '||customer_email FROM public.payment_transactions WHERE id='${id}'`).split(' ');
  const snapshot: OrderTaxSnapshot = { netTotal: net, taxTotal: tax, currency: tx[1].toLowerCase(), status: tax ? 'captured' : 'none', stripeTaxApplied: false,
    lines: [{ productId: tx[0], isBump: false, netAmount: net, taxAmount: tax, grossAmount: net + tax, vatRate: tax ? 23 : null,
      taxBehavior: tax ? 'inclusive' : null, taxabilityReason: null, breakdown: [] }] };
  expect(await persistTaxSnapshot(service(), id, snapshot)).toMatchObject({ matched: 1 });
  sql(`INSERT INTO public.coupon_redemptions(coupon_id,transaction_id,customer_email,discount_amount) VALUES('${coupon}','${id}','${tx[2]}',10)`);
}
function line(id: string): string {
  return sql(`SELECT coalesce(net_amount::text,'')||':'||coalesce(tax_amount::text,'')||':'||coalesce(base_net_amount::text,'NULL') FROM public.payment_line_items WHERE transaction_id='${id}'`);
}
function baseNet(id: string): string {
  return sql(`SELECT coalesce(base_net_amount::text,'NULL') FROM public.payment_line_items WHERE transaction_id='${id}'`);
}

beforeAll(() => {
  resetAffiliateDatabase();
  const env = getAffiliateTestConfig();
  state.client = createClient(env.API_URL, env.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  sql(`INSERT INTO public.products(id,name,slug,price,currency,is_active,is_refundable) VALUES
    ('${products.fixed}','Base Fixed Course','base-fixed-${products.fixed}',99.99,'PLN',true,false),
    ('${products.percent}','Base Percent Course','base-percent-${products.percent}',99.99,'PLN',true,false),
    ('${products.creator}','Base Creator Course','base-creator-${products.creator}',99.99,'PLN',true,false),
    ('${products.eur}','Base EUR Course','base-eur-${products.eur}',123,'EUR',true,false),
    ('${products.huf}','Base HUF Course','base-huf-${products.huf}',27777777.78,'HUF',true,false);
    INSERT INTO public.affiliate_rules(product_id,revision,enabled,fixed_minor,currency,created_at)
    VALUES('${products.fixed}',1,true,2000,'PLN','2026-01-01');
    INSERT INTO public.affiliate_rules(product_id,revision,enabled,percentage_bps,created_at) VALUES
    ('${products.percent}',1,true,3000,'2026-01-01'),('${products.eur}',1,true,2000,'2026-01-01'),('${products.huf}',1,true,3000,'2026-01-01');
    INSERT INTO public.affiliate_cocreator_rules(product_id,revision,member_id,fixed_minor,currency,created_at)
    VALUES('${products.creator}',1,'${creatorMember}',2000,'PLN','2026-01-01');
    UPDATE public.shop_config SET foreign_sales_mode='convert'; UPDATE public.sales_currencies SET enabled=true WHERE currency='JPY';`);
});
afterAll(() => {
  sql(`UPDATE public.shop_config SET foreign_sales_mode='off'; UPDATE public.sales_currencies SET enabled=false WHERE currency='JPY';`);
});

describe('base net amount of a line', () => {
  it('is computed when the net of a converted line becomes known, as at payment completion', () => {
    const id = order({ product: products.percent, fx: true, net: null, coupon: false });
    expect(baseNet(id)).toBe('NULL');
    sql(`UPDATE public.payment_line_items SET net_amount=${NET_EUR} WHERE transaction_id='${id}'`);
    expect(baseNet(id)).toBe(String(NET_PLN));
    expect(() => sql(`UPDATE public.payment_line_items SET base_net_amount=1 WHERE transaction_id='${id}'`)).toThrow(/derived from the line net/);
    sql(`UPDATE public.payment_line_items SET net_amount=${NET_EUR * 2} WHERE transaction_id='${id}'`);
    expect(baseNet(id)).toBe(String(Math.round(NET_EUR * 2 / 0.2298162)));
  });
  it('is computed from the net the payment completion writes, and the commission follows it', async () => {
    const id = await checkout({ product: products.fixed, currency: 'EUR', price: 22.99, vat: true, mid: 0.22531, rate: 0.2298162, base: ['PLN', 100.04, 10004] });
    expect(line(id)).toBe('::NULL');
    await complete(id, NET_EUR, 430);
    expect(line(id)).toBe(`${NET_EUR}:430:${NET_PLN}`);
    await drain();
    expect(commissions(id)).toEqual([`referral:PLN:${NET_PLN}:2000`]);
    // A commission in the charged currency does not match the order's base currency.
    expect(() => sql(`INSERT INTO public.affiliate_commissions(payment_id,line_item_id,member_id,rule_id,binding_id,livemode,session_created_at,paid_at,
      currency,base_minor,accrued_minor,self_referral,is_refundable,refund_period_days,hold_days,buffer_days,eligible_at,observed_refunded_gross,observed_status,dispute_seen)
      SELECT payment_id,line_item_id,member_id,rule_id,binding_id,true,session_created_at,paid_at,'EUR',${NET_EUR},0,self_referral,is_refundable,
      refund_period_days,hold_days,buffer_days,eligible_at,observed_refunded_gross,observed_status,dispute_seen FROM public.affiliate_commissions WHERE payment_id='${id}'`))
      .toThrow(/Commission references differ/);
  });
  it('holds a large line in a base currency with many minor units (70 000 € in HUF)', async () => {
    const id = await checkout({ product: products.huf, currency: 'EUR', price: 70000, vat: true, mid: 0.00247059, rate: 0.00252, base: ['HUF', 27777777.78, 2777777778] });
    await complete(id, 5691057, 1308943);
    expect(line(id)).toBe('5691057:1308943:2258355952');
    await drain();
    expect(commissions(id)).toEqual(['referral:HUF:2258355952:677506786']);
  });
  it('converts an order in a currency without minor units (JPY)', async () => {
    const id = await checkout({ product: products.percent, currency: 'JPY', price: 2000, vat: false, mid: 37.74509804, rate: 38.5, base: ['PLN', 51.95, 5195] });
    await complete(id, 2000, 0);
    expect(line(id)).toBe('2000:0:5195');
    await drain();
    expect(commissions(id)).toEqual(['referral:PLN:5195:1559']);
  });
  it('stays empty for an order without conversion', () => {
    const id = order({ product: products.eur, fx: false, net: null, coupon: false, amount: 12300 });
    sql(`UPDATE public.payment_line_items SET net_amount=10000 WHERE transaction_id='${id}'`);
    expect(baseNet(id)).toBe('NULL');
  });
});

describe('commission of a converted order', () => {
  it('pays a fixed 20 zł rule as 20 zł for an EUR sale, in the PLN balance', async () => {
    const id = order({ product: products.fixed, fx: true, net: NET_EUR });
    await drain();
    expect(commissions(id)).toEqual([`referral:PLN:${NET_PLN}:2000`]);
    expect(ledger(id)).toEqual(['accrual:2000:PLN']);
  });
  it('takes a percentage of the line net converted with the order rate', async () => {
    const id = order({ product: products.percent, fx: true, net: NET_EUR });
    await drain();
    expect(commissions(id)).toEqual([`referral:PLN:${NET_PLN}:${Math.round(NET_PLN * 0.3)}`]);
    expect(ledger(id)).toEqual([`accrual:${Math.round(NET_PLN * 0.3)}:PLN`]);
  });
  it('reverses half of the PLN commission when half of the EUR order is refunded', async () => {
    const id = order({ product: products.fixed, fx: true, net: NET_EUR });
    await drain();
    sql(`UPDATE public.payment_transactions SET refunded_amount=1150,status='refunded' WHERE id='${id}'`);
    await drain();
    expect(ledger(id)).toEqual(['accrual:2000:PLN', 'reversal:-1000:PLN']);
  });
  it('pays a co-creator fixed 20 zł share as 20 zł for an EUR sale', async () => {
    const id = order({ product: products.creator, fx: true, net: NET_EUR, coupon: false });
    await drain();
    expect(commissions(id)).toEqual([`cocreator:PLN:${NET_PLN}:2000`]);
    expect(ledger(id)).toEqual(['accrual:2000:PLN']);
  });
  it('reverses the whole PLN commission when the EUR order is disputed', async () => {
    const id = order({ product: products.fixed, fx: true, net: NET_EUR });
    await drain();
    sql(`UPDATE public.payment_transactions SET status='disputed' WHERE id='${id}'`);
    await drain();
    expect(ledger(id)).toEqual(['accrual:2000:PLN', 'reversal:-2000:PLN']);
  });
  it('waits for the net of a converted line and accrues once it arrives', async () => {
    const id = order({ product: products.fixed, fx: true, net: null });
    await drain();
    expect(sql(`SELECT status||':'||last_error_code FROM public.affiliate_work WHERE payment_id='${id}'`)).toBe('needs_review:net_unavailable');
    sql(`UPDATE public.payment_line_items SET net_amount=${NET_EUR} WHERE transaction_id='${id}';
      SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
      SELECT affiliate_work_retry('dddddddd-0000-4000-a000-000000000000','${id}',requested_generation,'Net snapshot ready') FROM public.affiliate_work WHERE payment_id='${id}';`);
    await drain();
    expect(ledger(id)).toEqual(['accrual:2000:PLN']);
  });
});

describe('commission of an order without conversion', () => {
  it('stays in the order currency with the same amounts and ledger entries', async () => {
    const eur = order({ product: products.eur, fx: false, net: 10000, amount: 12300 });
    const pln = order({ product: products.fixed, fx: false, net: 10000, currency: 'PLN', amount: 12300 });
    await drain();
    expect(commissions(eur)).toEqual(['referral:EUR:10000:2000']);
    expect(ledger(eur)).toEqual(['accrual:2000:EUR']);
    expect(commissions(pln)).toEqual(['referral:PLN:10000:2000']);
    expect(ledger(pln)).toEqual(['accrual:2000:PLN']);
    sql(`UPDATE public.payment_transactions SET refunded_amount=6150,status='refunded' WHERE id='${eur}'`);
    await drain();
    expect(ledger(eur)).toEqual(['accrual:2000:EUR', 'reversal:-1000:EUR']);
  });
});

describe('payout of commissions from converted orders', () => {
  it('counts an EUR sale towards the PLN balance and threshold and reserves it in PLN', async () => {
    const id = order({ product: products.fixed, fx: true, net: NET_EUR });
    sql(`UPDATE public.coupon_redemptions SET redeemed_at=now()-interval '90 days' WHERE transaction_id='${id}'`);
    await drain();
    const entry = sql(`SELECT l.id FROM public.affiliate_ledger l JOIN public.affiliate_commissions c ON c.id=l.commission_id WHERE c.payment_id='${id}'`);
    expect(sql(`SELECT threshold_minor||':'||available||':'||('${entry}'=ANY(entry_ids)) FROM public.affiliate_preview('${member}','PLN',now(),false)`)).toBe('1000:true:true');
    expect(sql(`SELECT '${entry}'=ANY(entry_ids) FROM public.affiliate_preview('${member}','EUR',now(),false)`)).toBe('f');
    const { data, error } = await service().rpc('affiliate_reserve', { p_actor: admin, p_member: member, p_currency: 'PLN', p_cutoff: new Date().toISOString(),
      p_member_version: Number(sql(`SELECT version FROM public.affiliate_memberships WHERE id='${member}'`)),
      p_program_version: Number(sql('SELECT version FROM public.affiliate_programs')), p_payee_reference: 'Base currency payout', p_livemode: false });
    expect(error).toBeNull();
    const payout = (data as { id: string }).id;
    expect(sql(`SELECT p.currency||':'||bool_or(a.entry_id='${entry}') FROM public.affiliate_payouts p
      JOIN public.affiliate_payout_allocations a ON a.payout_id=p.id WHERE p.id='${payout}' GROUP BY p.currency`)).toBe('PLN:true');
  });
});

it('reverses the same PLN commission for managed and direct refunds', async () => {
  const ids = ['direct','managed'].map(mode => {
    const id = order({ product: products.fixed, fx: false, net: 40650, amount: 50000, currency: 'PLN' });
    sql(`UPDATE public.payment_transactions SET sales_mode='${mode}' WHERE id='${id}'`);
    return id;
  });
  await drain();
  for (const [amount, status] of [[10000,'partially_refunded'],[50000,'refunded']] as const) {
    for (const id of ids) sql(`UPDATE public.payment_transactions SET refunded_amount=${amount},status='${status}' WHERE id='${id}'`);
    await drain();
    for (const id of ids) expect(ledger(id)).toEqual(['accrual:2000:PLN','reversal:-400:PLN',...(amount === 50000 ? ['reversal:-1600:PLN'] : [])]);
  }
});
