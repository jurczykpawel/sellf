/** A full refund gives the sale units it took back to the limit (#174); several units cannot pass the limit. */
import './mocks';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { complete, db, mail, network, openCheckout, orderOf, pay, product, run, transfer, visitor } from '../../helpers/shop-checkout';

const quantity = { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }, { id: 'quantity', min: 1, max: 10, mode: 'checkout' }] };
const onSale = (limit: number, values: Record<string, unknown> = {}) => product({ sale_price: 60, sale_quantity_limit: limit, checkout_profile: quantity, ...values });
const sold = async (id: string) => (await db.from('products').select('sale_quantity_sold').eq('id', id).single().throwOnError()).data.sale_quantity_sold;
const profile = (count: number, email: string) => ({ moduleValues: { buyer: { type: 'person', first_name: 'Ann', last_name: 'Buyer', email }, quantity: count } });

/** A card order paid through the real checkout routes and the completion RPC. */
async function cardOrder(productId: string, count = 1) {
  const email = mail('card');
  const opened = await openCheckout({ productId, email, quantity: count });
  expect((await pay(opened, productId, email, profile(count, email))).status).toBe(200);
  expect(await complete(opened.body.checkoutSessionId, email)).toMatchObject({ success: true });
  return orderOf(opened.body.checkoutSessionId);
}
const setStatus = (id: string, status: string, refunded: number) =>
  db.from('payment_transactions').update({ status, refunded_amount: refunded }).eq('id', id).throwOnError();

let config: Record<string, unknown>;
beforeAll(async () => {
  config = (await db.from('bank_transfer_config').select('*').single()).data!;
  await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: `SC ${run}`,
    bank_account_number: 'PL61109010140000071219812874', bank_transfer_max_unpaid_per_email: 100 }).eq('id', config.id as string).throwOnError();
});
afterAll(async () => { await db.from('bank_transfer_config').update(config).eq('id', config.id as string); });

/** The receipt day as the panel sends it: an exact time can be ahead of the database clock by a fraction of a second. */
const receiptDay = () => new Date().toISOString().slice(0, 10);

describe('sale counter', () => {
  it('returns each fully refunded unit once and offers the sale price again', async () => {
    visitor.ip = network();
    const course = await onSale(50, { sale_quantity_sold: 48 });
    const a = await cardOrder(course.id), b = await cardOrder(course.id);
    expect(await sold(course.id)).toBe(50);
    await setStatus(a.id, 'partially_refunded', 100);
    await setStatus(a.id, 'disputed', 100);
    expect(await sold(course.id)).toBe(50);
    await setStatus(a.id, 'refunded', a.amount);
    await setStatus(a.id, 'refunded', a.amount);
    await setStatus(b.id, 'refunded', b.amount);
    expect(await sold(course.id)).toBe(48);
    expect((await db.rpc('sale_units_left', { p_product_id: course.id })).data).toBe(2);
    // A refund that failed puts the order back and takes its unit again, once.
    await setStatus(a.id, 'completed', 0);
    await setStatus(a.id, 'completed', 0);
    expect(await sold(course.id)).toBe(49);
    await setStatus(a.id, 'refunded', a.amount);
    expect(await sold(course.id)).toBe(48);
  });

  it('returns the units of a refunded bank transfer', async () => {
    visitor.ip = network();
    const course = await onSale(5);
    const email = mail('transfer');
    const placed = await transfer({ productId: course.id, email, ...profile(3, email) });
    expect(placed.status).toBe(200);
    const admin = (await db.auth.admin.createUser({ email: mail('admin'), email_confirm: true })).data.user!.id;
    const order = (await db.from('payment_transactions').select('amount').eq('id', placed.body.orderId).single().throwOnError()).data;
    await db.from('admin_users').insert({ user_id: admin }).throwOnError();
    expect((await db.rpc('admin_bank_transfer_order', { p_id: placed.body.orderId, p_action: 'mark-paid', p_amount: order.amount,
      p_paid_at: receiptDay(), p_actor: admin }).throwOnError()).data).toMatchObject({ success: true });
    expect(await sold(course.id)).toBe(3);
    const refunded = await db.rpc('record_transfer_refund', { p_transaction_id: placed.body.orderId, p_admin_id: admin, p_actor: { type: 'user', id: admin },
      p_source: 'admin', p_request_tag: `sc-${run}`, p_amount: order.amount, p_has_slot: true });
    expect(refunded.error).toBeNull();
    expect(await sold(course.id)).toBe(0);
  });

  it('keeps units from before a counter reset out of the new pool', async () => {
    visitor.ip = network();
    const course = await onSale(10);
    const admin = (await db.auth.admin.createUser({ email: mail('reset'), email_confirm: true })).data.user!.id;
    const old = await cardOrder(course.id, 2);
    await db.rpc('reset_sale_quantity_sold', { p_product_id: course.id, p_performed_by: admin }).throwOnError();
    await cardOrder(course.id);
    await setStatus(old.id, 'refunded', old.amount);
    expect(await sold(course.id)).toBe(1);
    await setStatus(old.id, 'completed', 0);
    expect(await sold(course.id)).toBe(1);
  });

  it('leaves the counter alone for an order without a record', async () => {
    visitor.ip = network();
    const course = await onSale(10);
    const order = await cardOrder(course.id);
    await db.from('sale_unit_counts' as never).delete().eq('transaction_id', order.id);
    await setStatus(order.id, 'refunded', order.amount);
    expect(await sold(course.id)).toBe(1);
  });

  it('refuses a card or transfer order for more units than are left', async () => {
    visitor.ip = network();
    const course = await onSale(3, { sale_quantity_sold: 1 });
    expect(await openCheckout({ productId: course.id, email: mail('many'), quantity: 3 })).toMatchObject({ status: 409, body: { left: 2 } });
    const order = (count: number) => { const email = mail('units'); return transfer({ productId: course.id, email, ...profile(count, email) }); };
    expect(await order(3)).toMatchObject({ status: 409, body: { code: 'sale_units_unavailable', left: 2 } });
    // The card holds its units when the buyer pays.
    const holder = mail('hold'), opened = await openCheckout({ productId: course.id, email: holder, quantity: 2 });
    expect((await pay(opened, course.id, holder, profile(2, holder))).status).toBe(200);
    expect(await order(1)).toMatchObject({ status: 409, body: { left: 0 } });
    expect(await openCheckout({ productId: course.id, email: mail('late'), quantity: 1 })).toMatchObject({ status: 409, body: { left: 0 } });
    expect(await sold(course.id)).toBe(1);
  });
});

/** A stored order with the given line prices, completed by the payment RPC. */
async function placedOrder(lines: Array<Record<string, unknown> & { product_id: string; unit_price: number }>, extra: Record<string, unknown> = {}) {
  const session = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`, email = mail('placed');
  const currency = extra.fx ? 'EUR' : 'PLN';
  const total = lines.reduce((sum, line) => sum + Number(line.discounted_total ?? line.unit_price), 0);
  await db.rpc('place_order', { p_order: { product_id: lines[0].product_id, session_id: session, currency, customer_email: email, ...extra },
    p_lines: lines.map((line, i) => ({ item_type: i ? 'order_bump' : 'main_product', quantity: 1, total_price: line.unit_price,
      discounted_total: line.unit_price, currency, product_name: 'Held course', ...line })) }).throwOnError();
  await db.rpc('process_stripe_payment_completion_with_bump', { session_id_param: session, product_id_param: lines[0].product_id, customer_email_param: email,
    amount_total: Math.round(total * 100), currency_param: currency, stripe_payment_intent_id: `pi_${session.slice(8)}`,
    bump_product_ids_param: lines.length > 1 ? lines.slice(1).map(line => line.product_id) : undefined }).throwOnError();
  expect((await orderOf(session)).status).toBe('completed');
  return orderOf(session);
}
/** 60 PLN charged as 15 EUR. */
const converted = (baseUnit: number, totalBase: number) => ({ fx: { base_amount: totalBase * 100, base_currency: 'PLN', fx_margin_bps: 0,
  fx_rate: 0.25, fx_rate_mid: 0.25, fx_source: 'ecb', fx_rate_at: new Date().toISOString() },
  ...(baseUnit ? { metadata: { base_unit_price: baseUnit } } : {}) });

describe('sale counter counts units sold at the sale price', () => {
  let shop: Record<string, unknown>, eur: Record<string, unknown>;
  beforeAll(async () => {
    shop = (await db.from('shop_config').select('id,foreign_sales_mode,fx_margin_bps').single().throwOnError()).data!;
    eur = (await db.from('sales_currencies').select('*').eq('currency', 'EUR').single().throwOnError()).data!;
    await db.from('shop_config').update({ foreign_sales_mode: 'convert', fx_margin_bps: 0 }).eq('id', shop.id as string).throwOnError();
    await db.from('sales_currencies').update({ enabled: true, margin_bps: null }).eq('currency', 'EUR').throwOnError();
  });
  afterAll(async () => {
    await db.from('shop_config').update(shop).eq('id', shop.id as string).throwOnError();
    await db.from('sales_currencies').upsert(eur).throwOnError();
  });

  it('leaves a regular price purchase out, so a refund brings the sale back', async () => {
    visitor.ip = network();
    const course = await onSale(1);
    const promo = await cardOrder(course.id), regular = await cardOrder(course.id);
    expect([promo.amount, regular.amount]).toEqual([6000, 10000]);
    expect(await sold(course.id)).toBe(1);
    await setStatus(promo.id, 'refunded', promo.amount);
    expect(await sold(course.id)).toBe(0);
    expect((await db.rpc('sale_units_left', { p_product_id: course.id })).data).toBe(1);
  });

  it('counts both of two buyers who paid the sale price for the last unit', async () => {
    const course = await onSale(1);
    await placedOrder([{ product_id: course.id, unit_price: 60 }]);
    await placedOrder([{ product_id: course.id, unit_price: 60 }]);
    expect(await sold(course.id)).toBe(2);
  });

  it('judges a coupon order by the price before the coupon', async () => {
    const course = await onSale(5);
    await placedOrder([{ product_id: course.id, unit_price: 60, discounted_total: 30 }]);
    await placedOrder([{ product_id: course.id, unit_price: 100, discounted_total: 60 }]);
    await placedOrder([{ product_id: course.id, unit_price: 80 }]);
    expect(await sold(course.id)).toBe(1);
  });

  it('judges a converted order by the price in the product currency', async () => {
    const course = await onSale(5);
    await placedOrder([{ product_id: course.id, unit_price: 15, base_discounted_total: 60 }], converted(60, 60));
    await placedOrder([{ product_id: course.id, unit_price: 25, base_discounted_total: 100 }], converted(100, 100));
    expect(await sold(course.id)).toBe(1);
    // Without a saved product-currency price the unit counts.
    await placedOrder([{ product_id: course.id, unit_price: 25, base_discounted_total: 100 }], converted(0, 100));
    expect(await sold(course.id)).toBe(2);
  });

  it.each([['its own price', 30, 0], ['the sale price', 60, 1], ['the regular price', null, 0]] as const)(
    'counts an order bump sold at %s', async (_label, bumpPrice, counted) => {
      const course = await onSale(5), extra = await onSale(5);
      const bump = (await db.from('order_bumps').insert({ main_product_id: course.id, bump_product_id: extra.id, bump_title: 'Extra', bump_price: bumpPrice })
        .select('id').single().throwOnError()).data.id;
      const price = bumpPrice ?? 100;
      await placedOrder([{ product_id: course.id, unit_price: 60 }, { product_id: extra.id, unit_price: price, order_bump_id: bump }]);
      expect(await sold(extra.id)).toBe(counted);
      await placedOrder([{ product_id: course.id, unit_price: 15, base_discounted_total: 60 },
        { product_id: extra.id, unit_price: price / 4, base_discounted_total: price, order_bump_id: bump }], converted(60, 60 + price));
      expect(await sold(extra.id)).toBe(counted * 2);
    });

  it('judges a converted add-on by the price it was sold at, after its countdown ended', async () => {
    const course = await onSale(5), extra = await onSale(5);
    const bump = (await db.from('order_bumps').insert({ main_product_id: course.id, bump_product_id: extra.id, bump_title: 'Extra', bump_price: 60 })
      .select('id').single().throwOnError()).data.id;
    // The add-on price is the sale price, but this buyer paid the regular 100.
    const extras = converted(60, 160);
    await placedOrder([{ product_id: course.id, unit_price: 15, base_discounted_total: 60 },
      { product_id: extra.id, unit_price: 25, base_discounted_total: 100, order_bump_id: bump }],
    { ...extras, metadata: { ...extras.metadata, base_bump_prices: { [extra.id]: 100 } } });
    expect(await sold(extra.id)).toBe(0);
  });

  it('counts a payment without a stored order by the price it paid', async () => {
    const course = await onSale(1);
    const pay = async (amount: number) => {
      const email = mail('direct');
      await db.rpc('process_stripe_payment_completion_with_bump', { session_id_param: `cs_test_${crypto.randomUUID().replaceAll('-', '')}`,
        product_id_param: course.id, customer_email_param: email, amount_total: amount, currency_param: 'PLN',
        stripe_payment_intent_id: `pi_${crypto.randomUUID().replaceAll('-', '')}`, allow_inactive_product_param: true }).throwOnError();
    };
    await pay(6000);
    await pay(10000);
    expect(await sold(course.id)).toBe(1);
  });

  it('leaves out a transfer paid after the sale price changed', async () => {
    visitor.ip = network();
    const course = await onSale(5);
    const email = mail('changed');
    const placed = await transfer({ productId: course.id, email, ...profile(1, email) });
    expect(placed.status).toBe(200);
    await db.from('products').update({ sale_price: 50 }).eq('id', course.id).throwOnError();
    const admin = (await db.auth.admin.createUser({ email: mail('changer'), email_confirm: true })).data.user!.id;
    await db.from('admin_users').insert({ user_id: admin }).throwOnError();
    expect((await db.rpc('admin_bank_transfer_order', { p_id: placed.body.orderId, p_action: 'mark-paid', p_amount: 6000,
      p_paid_at: receiptDay(), p_actor: admin }).throwOnError()).data).toMatchObject({ success: true });
    expect(await sold(course.id)).toBe(0);
  });
});

describe('sale counter and a refund during a dispute', () => {
  it('takes the unit back when the refund fails and the dispute stands', async () => {
    const course = await onSale(1);
    const order = await placedOrder([{ product_id: course.id, unit_price: 60 }]);
    await setStatus(order.id, 'disputed', 0);
    expect(await sold(course.id)).toBe(1);
    await setStatus(order.id, 'refunded', order.amount);
    expect(await sold(course.id)).toBe(0);
    await setStatus(order.id, 'disputed', 0);
    await setStatus(order.id, 'disputed', 0);
    expect(await sold(course.id)).toBe(1);
  });
});

it('locks the product before the access row when a transfer is refunded, as a purchase does', async () => {
  visitor.ip = network();
  const course = await onSale(5), email = mail('locks');
  await db.auth.admin.createUser({ email, email_confirm: true });
  const admin = (await db.auth.admin.createUser({ email: mail('locker'), email_confirm: true })).data.user!.id;
  await db.from('admin_users').insert({ user_id: admin }).throwOnError();
  const placed = await transfer({ productId: course.id, email, ...profile(1, email) });
  await db.rpc('admin_bank_transfer_order', { p_id: placed.body.orderId, p_action: 'mark-paid', p_amount: 6000,
    p_paid_at: receiptDay(), p_actor: admin }).throwOnError();
  const args = ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-qAt'];
  const waiting = () => execFileSync('docker', [...args, '-c',
    "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query ILIKE '%record_transfer_refund%'"]).toString().trim();
  // A purchase holds the product, then reaches for the buyer's access row.
  const purchase = spawn('docker', args);
  let output = '';
  purchase.stdout.on('data', chunk => { output += chunk; });
  purchase.stderr.on('data', chunk => { output += chunk; });
  purchase.stdin.write(`BEGIN; SELECT 'product' FROM public.products WHERE id='${course.id}' FOR NO KEY UPDATE;\n`);
  await expect.poll(() => output).toContain('product');
  const refund = db.rpc('record_transfer_refund', { p_transaction_id: placed.body.orderId, p_admin_id: admin, p_actor: { type: 'user', id: admin },
    p_source: 'admin', p_request_tag: `lock-${run}`, p_amount: 6000, p_has_slot: true }).then(result => result);
  await expect.poll(waiting, { timeout: 45_000 }).toBe('1');
  purchase.stdin.end(`SELECT id FROM public.user_product_access WHERE product_id='${course.id}' FOR UPDATE; COMMIT;\n`);
  await once(purchase, 'close');
  expect(output).not.toContain('ERROR');
  expect((await refund).error).toBeNull();
  expect(await sold(course.id)).toBe(0);
}, 90_000);
