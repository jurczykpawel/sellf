/** A full refund gives the sale units it took back to the limit (#174); several units cannot pass the limit. */
import './mocks';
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
      p_paid_at: new Date().toISOString(), p_actor: admin }).throwOnError()).data).toMatchObject({ success: true });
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
