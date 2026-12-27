/** `base_unit_price` is read from a converted order only; on any other order it is the integration's own note. */
import './mocks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { complete, db, mail, network, openCheckout, orderOf, pay, product, visitor } from '../../helpers/shop-checkout';

const onSale = () => product({ price: 149, sale_price: 99, sale_quantity_limit: 1 });
async function open(productId: string, extra: Record<string, unknown> = {}) {
  visitor.ip = network();
  const email = mail('note');
  const opened = await openCheckout({ productId, email, ...extra });
  expect(opened.status).toBe(200);
  return { opened, email, session: opened.body.checkoutSessionId as string };
}
async function note(session: string, value: unknown) {
  const order = await orderOf(session);
  await db.from('payment_transactions').update({ metadata: { ...order.metadata, base_unit_price: value } }).eq('id', order.id).throwOnError();
}
const soldOut = (id: string) => db.from('products').update({ sale_quantity_sold: 1 }).eq('id', id).throwOnError();

describe('an integration note named base_unit_price', () => {
  it('does not stop a paid order when it is text', async () => {
    const course = await product();
    const { email, session } = await open(course.id);
    await note(session, '99,00 zł');
    expect((await complete(session, email)).success).toBe(true);
    expect((await orderOf(session)).status).toBe('completed');
    const access = await db.from('guest_purchases').select('id').eq('product_id', course.id).eq('customer_email', email).throwOnError();
    expect(access.data).toHaveLength(1);
  });

  it('leaves the sale pool check in place when it is a number', async () => {
    const course = await onSale();
    const { email, session } = await open(course.id);
    await note(session, 149);
    await soldOut(course.id);
    expect(await complete(session, email)).toMatchObject({ success: false, reconciliation_reason: 'price_changed' });
  });

  it('still holds the sale unit at "Pay"', async () => {
    const course = await onSale();
    const first = await open(course.id), second = await open(course.id);
    for (const { session } of [first, second]) await note(session, 149);
    expect((await pay(first.opened, course.id, first.email)).status).toBe(200);
    expect(await pay(second.opened, course.id, second.email)).toMatchObject({ status: 409, body: { code: 'sale_units_unavailable', left: 0 } });
  });
});

describe('the product-currency price of a converted order', () => {
  const settings = () => db.from('shop_config').select('id,foreign_sales_mode,default_currency').single().throwOnError();
  const euro = () => db.from('sales_currencies').select('*').eq('currency', 'EUR').single().throwOnError();
  let shop: NonNullable<Awaited<ReturnType<typeof settings>>['data']>;
  let row: NonNullable<Awaited<ReturnType<typeof euro>>['data']>;
  beforeAll(async () => {
    shop = (await settings()).data!;
    row = (await euro()).data!;
    await db.from('shop_config').update({ foreign_sales_mode: 'convert', default_currency: 'PLN' }).eq('id', shop.id).throwOnError();
    await db.from('sales_currencies').update({ enabled: true, rate_mode: 'fixed', fixed_rate: 0.25, fixed_rate_base: 'PLN' }).eq('currency', 'EUR').throwOnError();
  });
  afterAll(async () => {
    await db.from('shop_config').update(shop).eq('id', shop.id).throwOnError();
    await db.from('sales_currencies').upsert(row).throwOnError();
  });

  it('still finds the sale pool used up', async () => {
    const course = await onSale();
    const { email, session, opened } = await open(course.id, { currency: 'EUR' });
    expect(await orderOf(session)).toMatchObject({ base_currency: 'PLN', metadata: { base_unit_price: 99 } });
    await soldOut(course.id);
    expect(await pay(opened, course.id, email)).toMatchObject({ status: 409, body: { code: 'sale_units_unavailable', left: 0 } });
    expect(await complete(session, email, 'EUR')).toMatchObject({ success: false, reconciliation_reason: 'price_changed' });
  });
});
