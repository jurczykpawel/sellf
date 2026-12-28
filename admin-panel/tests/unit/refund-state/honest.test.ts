/** Every way of refunding an order, for an account and a guest: the order, the access and repeats. */
import { account, administrator, db, deliver, fakeStripe, held, order, row, type Order } from './shop';
import { beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as refundV1 } from '@/app/api/v1/payments/[id]/refund/route';
import { PATCH } from '@/app/api/v1/refund-requests/[id]/route';
import { processRefund } from '@/lib/actions/payment';

beforeAll(async () => { await administrator(); });

const json = (url: string, method: string, body: object) =>
  new NextRequest(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
type Path = 'panel' | 'api' | 'request' | 'stripe';
async function refund(path: Path, o: Order, stripe: ReturnType<typeof fakeStripe>, amount: number) {
  if (path === 'panel') expect((await processRefund({ transactionId: o.id, amount })).success).toBe(true);
  if (path === 'api') expect((await refundV1(json(`http://localhost/api/v1/payments/${o.id}/refund`, 'POST', { amount }), { params: Promise.resolve({ id: o.id }) })).status).toBe(200);
  if (path === 'request') {
    const { data, error } = await (await db()).from('refund_requests').insert({ transaction_id: o.id, product_id: o.product, customer_email: o.email,
      requested_amount: amount, currency: 'PLN', status: 'pending' }).select('id').single();
    expect(error).toBeNull();
    const response = await PATCH(json(`http://localhost/api/v1/refund-requests/${data!.id}`, 'PATCH', { action: 'approve' }), { params: Promise.resolve({ id: data!.id }) });
    expect(response.status).toBe(200);
  }
  if (path === 'stripe') stripe.refund(o.pi, amount);
  const [made] = stripe.refunds(o.pi);
  // Stripe reports the same refund in several events, in any order and more than once.
  expect(await deliver('refund.updated', made)).toBe(200);
  expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
  expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
}

describe.each(['panel', 'api', 'request', 'stripe'] as const)('refund from %s', path => {
  it.each([['account', false], ['guest', true]] as const)('%s: a part keeps the access, the rest ends it', async (_name, guest) => {
    const stripe = fakeStripe(), o = await order({ guest });
    stripe.pay(o.pi);
    const access = guest ? 0 : 3;
    expect(held(o)).toBe(access);
    await refund(path, o, stripe, 2000);
    expect(row(o)).toMatchObject({ status: 'partially_refunded', refunded_amount: 2000 });
    expect(held(o)).toBe(access);
    if (path === 'request') return;
    await refund(path, o, stripe, 8000);
    expect(row(o)).toMatchObject({ status: 'refunded', refunded_amount: 10000 });
    expect(held(o)).toBe(0);
    if (guest) { await account(o.email); expect(held(o)).toBe(0); }
  });
  it('a full refund of the whole order in one step ends the access', async () => {
    const stripe = fakeStripe(), o = await order();
    stripe.pay(o.pi);
    await refund(path, o, stripe, 10000);
    expect(row(o)).toMatchObject({ status: 'refunded', refunded_amount: 10000 });
    expect(held(o)).toBe(0);
  });
});
