/** The honest buyer's road: paid in time, paid late, cancelled. */
import { coupon, elapse, h, hasAccess, invoice, job, markPaid, operate, order, place, product, seats, session, signIn, used } from './kit';
import { mail } from '../../helpers/shop-checkout';
import { describe, expect, it } from 'vitest';

describe('a transfer order from placement to its end', () => {
  it('with a coupon, paid in time: one use and the product', async () => {
    const course = await product(), code = coupon(course.id, 1), email = mail('honest');
    const user = await signIn(email);
    const placed = await place({ productId: course.id, email, couponCode: code.code });
    expect(placed.status).toBe(200);
    expect(await markPaid(placed.id)).toMatchObject({ success: true });
    expect(await order(placed.id)).toMatchObject({ status: 'completed', amount: 5000 });
    expect(await used(code.id)).toBe(1);
    expect(hasAccess(user, course.id)).toBe(true);
  });

  it('for an event with an automatic invoice, paid on day 10: seat and access', async () => {
    const event = await session(), email = mail('event');
    const user = await signIn(email);
    h.autoInvoice = true;
    const placed = await place({ ...event, email });
    expect(await invoice(placed.id)).toMatchObject({ status: 'issued' });
    elapse(placed.id, 10);
    await job();
    expect(await markPaid(placed.id)).toMatchObject({ success: true });
    expect(seats(placed.id)).toBe('confirmed');
    expect(hasAccess(user, event.productId)).toBe(true);
  });

  it('paid after its payment term: the saved amount still buys the product', async () => {
    const course = await product(), email = mail('late');
    const user = await signIn(email);
    const placed = await place({ productId: course.id, email });
    elapse(placed.id, 20);
    await job();
    expect(await markPaid(placed.id)).toMatchObject({ success: true });
    expect(hasAccess(user, course.id)).toBe(true);
  });

  it('cancelled by the seller: the coupon use comes back', async () => {
    const course = await product(), code = coupon(course.id, 1);
    const placed = await place({ productId: course.id, email: mail('cancel'), couponCode: code.code });
    expect(await operate(placed.id, { action: 'cancel', reason: 'Buyer resigned' })).toMatchObject({ success: true });
    expect(await used(code.id)).toBe(0);
  });
});
