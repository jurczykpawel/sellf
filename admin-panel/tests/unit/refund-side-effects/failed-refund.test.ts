/** A full refund that fails returns the order to the dispute still open on it. */
import { administrator, deliver, fakeStripe, held, order, row } from '../refund-state/shop';
import { beforeAll, describe, expect, it } from 'vitest';
import { dispute } from './kit';

beforeAll(async () => { await administrator(); });

async function refunded(disputed: boolean) {
  const stripe = fakeStripe(), o = await order();
  stripe.pay(o.pi);
  if (disputed) await dispute(stripe, o.pi, 'needs_response');
  const made = stripe.refund(o.pi, 10000);
  expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
  expect(row(o).status).toBe('refunded');
  made.status = 'failed';
  expect(await deliver('refund.failed', made)).toBe(200);
  return { stripe, o };
}

describe('a full refund that fails', () => {
  it('leaves a disputed order disputed, and winning the dispute gives the access back', async () => {
    const { stripe, o } = await refunded(true);
    expect(row(o)).toMatchObject({ status: 'disputed', refunded_amount: 0 });
    expect(held(o)).toBe(0);
    await dispute(stripe, o.pi, 'won');
    expect(row(o).status).toBe('completed');
    expect(held(o)).toBe(3);
  });

  it('without a dispute completes the order again', async () => {
    const { o } = await refunded(false);
    expect(row(o).status).toBe('completed');
    expect(held(o)).toBe(3);
  });

  it('leaves the order of a lost dispute disputed, without access', async () => {
    const stripe = fakeStripe(), o = await order();
    stripe.pay(o.pi);
    await dispute(stripe, o.pi, 'needs_response');
    const made = stripe.refund(o.pi, 10000);
    expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
    await dispute(stripe, o.pi, 'lost');
    made.status = 'failed';
    expect(await deliver('refund.failed', made)).toBe(200);
    expect(row(o)).toMatchObject({ status: 'disputed', refunded_amount: 0 });
    expect(held(o)).toBe(0);
  });

  it('that is canceled instead leaves the disputed order disputed too', async () => {
    const stripe = fakeStripe(), o = await order();
    stripe.pay(o.pi);
    await dispute(stripe, o.pi, 'needs_response');
    const made = stripe.refund(o.pi, 10000);
    expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
    made.status = 'canceled';
    expect(await deliver('refund.updated', made)).toBe(200);
    expect(row(o)).toMatchObject({ status: 'disputed', refunded_amount: 0 });
  });
});
