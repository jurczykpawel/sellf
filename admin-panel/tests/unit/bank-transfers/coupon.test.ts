/** A coupon use of an unpaid transfer order goes back after the payment term; the order keeps its price. */
import { coupon, elapse, job, markPaid, operate, order, place, product, settled, used, sql } from './kit';
import { db, mail } from '../../helpers/shop-checkout';
import { describe, expect, it } from 'vitest';

async function couponOrder(limit = 1) {
  const course = await product(), code = coupon(course.id, limit);
  const placed = await place({ productId: course.id, email: mail('first'), couponCode: code.code });
  expect(placed.status).toBe(200);
  return { course, code, id: placed.id };
}
const returns = (id: string) => Number(sql(`SELECT count(*) FROM public.audit_log WHERE new_values->>'action'='order.coupon_returned' AND new_values->>'transaction_id'='${id}';`));
const redemptions = (id: string) => Number(sql(`SELECT count(*) FROM public.coupon_redemptions WHERE transaction_id='${id}';`));
const second = (made: Awaited<ReturnType<typeof couponOrder>>) => place({ productId: made.course.id, email: mail('second'), couponCode: made.code.code });

describe('coupon of an unpaid transfer order', () => {
  it('stays taken until the payment term', async () => {
    const made = await couponOrder();
    elapse(made.id, 13);
    await job();
    expect(await used(made.code.id)).toBe(1);
    expect((await second(made)).status).toBe(400);
  });

  it('returns after the term, once, and the order stays open at the same amount', async () => {
    const made = await couponOrder();
    elapse(made.id, 15);
    await job();
    await job();
    expect(await used(made.code.id)).toBe(0);
    expect(returns(made.id)).toBe(1);
    expect(await order(made.id)).toMatchObject({ status: 'awaiting_payment', amount: 5000 });
    expect((await second(made)).status).toBe(200);
  });

  it('is recorded again when the late payment is booked, even over the limit', async () => {
    const made = await couponOrder();
    elapse(made.id, 20);
    await job();
    expect((await second(made)).status).toBe(200);
    expect(await markPaid(made.id)).toMatchObject({ success: true });
    expect(await order(made.id)).toMatchObject({ status: 'completed', amount: 5000 });
    expect(await used(made.code.id)).toBe(2);
    expect(redemptions(made.id)).toBe(1);
  });

  it('is recorded again when the late payment comes through the payment link', async () => {
    const made = await couponOrder();
    elapse(made.id, 20);
    await job();
    expect(await used(made.code.id)).toBe(0);
    const now = new Date(), session = `cs_test_${made.id.replaceAll('-', '')}`;
    const attempt = await db.rpc('open_order_payment_attempt', { p_id: made.id, p_kind: 'settle', p_amount: 5000, p_currency: 'PLN',
      p_expires_at: new Date(now.getTime() + 1800_000).toISOString(), p_now: now.toISOString() }).throwOnError();
    const attemptId = (attempt.data as { id: string }).id;
    await db.from('order_payment_attempts').update({ status: 'open', stripe_session_id: session }).eq('id', attemptId).throwOnError();
    const done = await db.rpc('complete_order_payment_attempt', { p_attempt: attemptId, p_session_id: session,
      p_payment_intent: `pi_${made.id.replaceAll('-', '')}`, p_amount: 5000, p_now: now.toISOString() }).throwOnError();
    await settled();
    expect(done.data).toMatchObject({ result: 'completed' });
    expect(await used(made.code.id)).toBe(1);
    expect(redemptions(made.id)).toBe(1);
  });

  it('goes back only once when the seller cancels after the term', async () => {
    const made = await couponOrder(5);
    await second(made);
    elapse(made.id, 15);
    await job();
    expect(await used(made.code.id)).toBe(1);
    expect(await operate(made.id, { action: 'cancel', reason: 'No payment' })).toMatchObject({ success: true });
    expect(await used(made.code.id)).toBe(1);
  });
});
