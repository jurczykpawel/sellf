/** A sale price with a unit limit is charged only for units that are still free. */
import './mocks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { complete, coupon, db, orderOf, embed, holds, mail, network, openCheckout, pay, product, run, sessions, transfer, visitor } from '../../helpers/shop-checkout';

const quantity = { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }, { id: 'quantity', min: 1, max: 10, mode: 'checkout' }] };
const onSale = (limit: number, values: Record<string, unknown> = {}) => product({ sale_price: 60, sale_quantity_limit: limit, checkout_profile: quantity, ...values });
const profile = (count: number, email: string) => ({ moduleValues: { buyer: { type: 'person', first_name: 'Ann', last_name: 'Buyer', email }, quantity: count } });

let config: Record<string, unknown>;
beforeAll(async () => {
  config = (await db.from('bank_transfer_config').select('*').single()).data!;
  const saved = await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: `P3B ${run}`,
    bank_account_number: 'PL61109010140000071219812874', bank_transfer_max_unpaid_per_email: 100 }).eq('id', config.id as string);
  if (saved.error) throw saved.error;
});
afterAll(async () => { await db.from('bank_transfer_config').update(config).eq('id', config.id as string); });

describe('sale units', () => {
  it.each([false, true])('stops Pay after another order bought the last unit (limited coupon: %s)', async withCode => {
    visitor.ip = network();
    const course = await onSale(1, { sale_price: 50, checkout_profile: null, embed_enabled: true });
    const email = mail('waiting'), other = mail('first');
    const couponCode = withCode ? (await coupon(course.id)).code : undefined;
    const cart = { productId: course.id, email, couponCode };
    const waiting = await openCheckout(cart);
    expect(waiting.body.amount).toBe(withCode ? 2500 : 5000);
    const first = await openCheckout({ productId: course.id, email: other });
    expect((await pay(first, course.id, other)).status).toBe(200);
    expect(await complete(first.body.checkoutSessionId, other)).toMatchObject({ success: true });
    expect(await pay(waiting, course.id, email)).toMatchObject({ status: 409, body: { code: 'sale_units_unavailable', left: 0 } });
    expect((await orderOf(waiting.body.checkoutSessionId)).status).toBe('pending');
    const regular = await openCheckout({ ...cart, saleSoldOut: true, clientSecret: waiting.body.clientSecret, bindingToken: waiting.body.bindingToken });
    expect(regular.body.amount).toBe(withCode ? 5000 : 10000);
    expect((await pay(regular, course.id, email)).status).toBe(200);
    const embedded = await embed({ productSlug: course.slug });
    expect(sessions.get(embedded.body.sessionId)?.amount_subtotal).toBe(10000);
  });

  it('keeps a sale price that ended by date while its units remain', async () => {
    visitor.ip = network();
    const course = await onSale(1, { checkout_profile: null }), email = mail('date');
    const opened = await openCheckout({ productId: course.id, email });
    await db.from('products').update({ sale_price_until: new Date(Date.now() - 60000).toISOString() }).eq('id', course.id).throwOnError();
    expect((await pay(opened, course.id, email)).status).toBe(200);
  });

  it('refuses more units than are left, with their number (F-c730b5e8f9)', async () => {
    visitor.ip = network();
    const course = await onSale(2);
    expect(await openCheckout({ productId: course.id, email: mail('five'), quantity: 5 })).toMatchObject({ status: 409, body: { code: 'sale_units_unavailable', left: 2 } });
  });

  it('gives the last unit to the first buyer who pays, then shows the regular price (F-6b49f4c11c)', async () => {
    visitor.ip = network();
    const course = await onSale(1, { checkout_profile: null });
    const [a, b] = [mail('a'), mail('b')];
    const first = await openCheckout({ productId: course.id, email: a }), second = await openCheckout({ productId: course.id, email: b });
    expect(sessions.get(first.body.checkoutSessionId)!.amount_subtotal).toBe(6000);
    expect((sessions.get(first.body.checkoutSessionId)!.expires_at - Date.now() / 1000) / 60).toBeLessThanOrEqual(60);
    expect((await pay(first, course.id, a)).status).toBe(200);
    expect(await pay(second, course.id, b)).toMatchObject({ status: 409, body: { code: 'sale_units_unavailable', left: 0 } });
    expect(await openCheckout({ productId: course.id, email: b })).toMatchObject({ status: 409, body: { left: 0 } });
    const regular = await openCheckout({ productId: course.id, email: b, saleSoldOut: true });
    expect(sessions.get(regular.body.checkoutSessionId)!.amount_subtotal).toBe(10000);
    expect((await pay(regular, course.id, b)).status).toBe(200);
  });

  it('charges the regular price in the embed once the units are held', async () => {
    visitor.ip = network();
    const course = await onSale(1, { checkout_profile: null, embed_enabled: true });
    const first = await embed({ productSlug: course.slug }), second = await embed({ productSlug: course.slug });
    expect([first, second].map(r => sessions.get(r.body.sessionId)!.amount_subtotal)).toEqual([6000, 10000]);
    expect(await holds('product_id', course.id)).toHaveLength(1);
  });

  it('asks the buyer to review the regular price before placing a transfer', async () => {
    visitor.ip = network();
    const course = await onSale(1, { sale_quantity_sold: 1 }), email = mail('transfer');
    const order = { productId: course.id, email, ...profile(1, email) };
    expect(await transfer({ ...order, shownUnitPrice: 60 })).toMatchObject({ status: 409, body: { code: 'price_changed', price: 100 } });
    expect((await db.from('payment_transactions').select('id').eq('product_id', course.id).throwOnError()).data).toEqual([]);
    expect(await transfer({ ...order, shownUnitPrice: 100 })).toMatchObject({ status: 200, body: { amount: 10000 } });
  });

  it('counts unpaid transfers and frees their units on cancellation (F-82c5f5b741)', async () => {
    visitor.ip = network();
    const course = await onSale(1);
    const order = (email: string) => transfer({ productId: course.id, email, ...profile(1, email) });
    const first = await order(mail('t1'));
    expect(first.status).toBe(200);
    expect(await order(mail('t2'))).toMatchObject({ status: 409, body: { code: 'sale_units_unavailable', left: 0 } });
    const cancelled = await db.rpc('cancel_unpaid_order', { p_transaction_id: first.body.orderId, p_reason: 'test' });
    expect(cancelled.error).toBeNull();
    expect((await order(mail('t3'))).status).toBe(200);
  });

  it('gives the last unit to one of two parallel transfers', async () => {
    visitor.ip = network();
    const course = await onSale(1);
    const results = await Promise.all([mail('p1'), mail('p2')].map(email => transfer({ productId: course.id, email, ...profile(1, email) })));
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  });
});
