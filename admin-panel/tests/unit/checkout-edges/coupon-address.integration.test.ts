/** The per-person and address rules of a coupon apply to the address that pays. */
import '../holds/mocks';
import { afterAll, describe, expect, it } from 'vitest';
import { complete, coupon, db, holds, mail, network, openCheckout, orderOf, pay, product, visitor } from '../../helpers/shop-checkout';

const made: string[] = [];
async function setup(values: Record<string, unknown> = {}) {
  visitor.ip = network();
  const course = await product();
  made.push(course.id);
  const code = await coupon(course.id, { usage_limit_global: 5, ...values });
  const open = (email?: string) => openCheckout({ productId: course.id, couponCode: code.code, ...(email ? { email } : {}) });
  return { course, code, open };
}
async function usedBy(open: (email?: string) => ReturnType<typeof openCheckout>, courseId: string, email: string) {
  const first = await open(email);
  expect((await pay(first, courseId, email)).status).toBe(200);
  expect((await complete(first.body.checkoutSessionId, email)).success).toBe(true);
}

afterAll(async () => {
  await db.from('coupons').delete().overlaps('allowed_product_ids', made);
  const { data } = await db.from('payment_transactions').select('id').in('product_id', made);
  const ids = (data ?? []).map((row) => row.id);
  if (ids.length) await db.from('payment_transactions').delete().in('id', ids);
  await db.from('products').delete().in('id', made);
});

describe('coupon of a payment session', () => {
  it('lets a guest pay with the address given at "Pay"', async () => {
    const { course, code, open } = await setup();
    const email = mail('honest');
    const opened = await open();
    expect((await pay(opened, course.id, email)).status).toBe(200);
    expect((await complete(opened.body.checkoutSessionId, email)).success).toBe(true);
    expect((await orderOf(opened.body.checkoutSessionId)).metadata).not.toHaveProperty('coupon_not_redeemed');
    expect(await holds('coupon_id', code.id)).toEqual([]);
  });

  it('holds for the seller a payment by an address that has used its uses', async () => {
    const { course, open } = await setup();
    const used = mail('used');
    await usedBy(open, course.id, used);
    const opened = await open();
    expect((await pay(opened, course.id, mail('other'))).status).toBe(200);
    expect(await complete(opened.body.checkoutSessionId, used)).toMatchObject({ success: false, reconciliation_reason: 'coupon_not_redeemed' });
  });

  it('checks the address the session is opened for, whatever the form sends', async () => {
    const { course, open } = await setup();
    const fixed = mail('fixed');
    const waiting = await open(fixed);
    await usedBy(open, course.id, fixed);
    // Stripe keeps the address of such a session, so this one pays.
    expect(await pay(waiting, course.id, mail('other'))).toMatchObject({ status: 409, body: { code: 'coupon_unavailable' } });
  });

  it('moves the reservation when the buyer corrects the address', async () => {
    const { course, code, open } = await setup();
    const opened = await open(), first = mail('typo'), corrected = mail('right');
    expect((await pay(opened, course.id, first)).status).toBe(200);
    expect((await pay(opened, course.id, corrected)).status).toBe(200);
    expect((await holds('coupon_id', code.id)).map((hold) => hold.customer_email)).toEqual([corrected]);
  });
});
