/** One decision per refund request, the note of a refund and the hourly limit of recorded refunds. */
import { administrator, db, deliver, fakeStripe, h, order, row, sql, pause, type Order } from './shop';
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { PATCH } from '@/app/api/v1/refund-requests/[id]/route';
import { POST as refundV1 } from '@/app/api/v1/payments/[id]/refund/route';
import { takeRateLimitSlot, RATE_LIMITS } from '@/lib/rate-limiting';

beforeEach(async () => { await administrator(); });

async function request(o: Order, amount = 3000): Promise<string> {
  const { data, error } = await (await db()).from('refund_requests').insert({ transaction_id: o.id, product_id: o.product, customer_email: o.email,
    requested_amount: amount, currency: 'PLN', status: 'pending' }).select('id').single();
  if (error) throw error;
  return data.id;
}
const patch = (id: string, body: object) => PATCH(new NextRequest(`http://localhost/api/v1/refund-requests/${id}`,
  { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const saved = (id: string): { status: string; admin_response: string | null } =>
  JSON.parse(sql(`SELECT json_build_object('status',status,'admin_response',admin_response) FROM public.refund_requests WHERE id='${id}';`));
const reason = async (response: Response) => (await response.json()).error?.details?.reason;
async function card() {
  const stripe = fakeStripe(), o = await order();
  stripe.pay(o.pi);
  return { stripe, o, id: await request(o) };
}

/** Holds the next two decisions until both callers have read the request as pending. */
function decideTogether() {
  let waiting = 0, open = () => {};
  const both = new Promise<void>(resolve => { open = resolve; });
  h.beforeRpc = async name => {
    if (name !== 'decide_refund_request') return;
    if (++waiting === 2) { h.beforeRpc = null; open(); }
    await both;
  };
}

describe('one decision per refund request', () => {
  it('approve and reject at the same time: one decision, the other gets 409', async () => {
    const { stripe, o, id } = await card();
    stripe.state.delayMs = 500;
    decideTogether();
    const [a, b] = await Promise.all([patch(id, { action: 'approve' }), patch(id, { action: 'reject' })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(saved(id).status).toBe(a.status === 200 ? 'approved' : 'rejected');
    expect(stripe.refunds(o.pi)).toHaveLength(a.status === 200 ? 1 : 0);
  });
  it('reject and approve of a bank transfer at the same time: one decision', async () => {
    const o = await order({ transfer: true }), id = await request(o);
    // The rejection lands after the approval has read the request and before it records the refund.
    h.beforeRpc = async name => {
      if (name !== 'record_transfer_refund') return;
      h.beforeRpc = null;
      expect((await patch(id, { action: 'reject' })).status).toBe(200);
    };
    const approval = await patch(id, { action: 'approve', bank_transfer_sent: true });
    expect(approval.status).toBe(409);
    expect(await reason(approval)).toEqual(['request_not_open']);
    expect(saved(id).status).toBe('rejected');
    expect(row(o).refunded_amount).toBe(0);
  });
  it('two approvals with different amounts: one refund, the request stays approved', async () => {
    const { stripe, o, id } = await card();
    stripe.state.delayMs = 500;
    decideTogether();
    const [a, b] = await Promise.all([patch(id, { action: 'approve', amount: 3000 }), patch(id, { action: 'approve', amount: 4000 })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(stripe.refunds(o.pi)).toHaveLength(1);
    expect(saved(id).status).toBe('approved');
  });
  it('an approval that finds its refund with another amount leaves the request approved', async () => {
    const { stripe, o, id } = await card();
    expect((await patch(id, { action: 'approve', amount: 3000 })).status).toBe(200);
    sql(`UPDATE public.refund_requests SET status='pending' WHERE id='${id}';`);
    const again = await patch(id, { action: 'approve', amount: 4000 });
    expect(again.status).toBe(409);
    expect(saved(id).status).toBe('approved');
    expect(stripe.refunds(o.pi)).toHaveLength(1);
  });
  it('a refusal by Stripe reopens the request and it can be approved again, also with another amount', async () => {
    const { stripe, o, id } = await card();
    stripe.state.refuse = true;
    expect((await patch(id, { action: 'approve' })).status).toBe(500);
    expect(saved(id).status).toBe('pending');
    stripe.state.refuse = false;
    expect((await patch(id, { action: 'approve', amount: 2000 })).status).toBe(200);
    expect(saved(id).status).toBe('approved');
    expect(row(o).refunded_amount).toBe(2000);
  });
  it('a rejected request can still be approved', async () => {
    const { o, id } = await card();
    expect((await patch(id, { action: 'reject' })).status).toBe(200);
    expect((await patch(id, { action: 'approve' })).status).toBe(200);
    expect(saved(id).status).toBe('approved');
    expect(row(o).refunded_amount).toBe(3000);
  });
  it('a decision is undone only by the approval that made it', async () => {
    const { id } = await card();
    const client = await db();
    const decide = (status: string, expected: string, decidedAt?: string) => client.rpc('decide_refund_request', { p_request_id: id, p_status: status,
      p_admin_id: h.admin, p_admin_response: '', p_actor: { type: 'user', id: h.admin }, p_expected_status: expected, p_decided_at: decidedAt });
    const first = (await decide('approved', 'pending')).data![0];
    await decide('pending', 'approved', first.processed_at!);
    await pause(10);
    expect((await decide('approved', 'pending')).data).toHaveLength(1);
    expect((await decide('pending', 'approved', first.processed_at!)).data).toHaveLength(0);
    expect((await decide('rejected', 'pending')).data).toHaveLength(0);
    expect(saved(id).status).toBe('approved');
  });
});

describe('a long answer to the buyer', () => {
  const answer = 'Zwracamy'.repeat(190);
  it.each(['card', 'bank transfer'] as const)('%s: the refund is stored on the order and announced once, the request keeps the whole answer', async kind => {
    const stripe = fakeStripe(), o = await order({ transfer: kind === 'bank transfer' });
    stripe.pay(o.pi);
    const id = await request(o);
    const response = await patch(id, { action: 'approve', admin_response: answer, bank_transfer_sent: kind === 'bank transfer' || undefined });
    expect(response.status).toBe(200);
    expect(row(o)).toMatchObject({ status: 'partially_refunded', refunded_amount: 3000, refund_reason: answer.slice(0, 1000) });
    expect(saved(id).admin_response).toBe(answer);
    if (kind === 'card') expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
    expect(sql(`SELECT count(*) FROM public.business_events WHERE event_type='refund.issued' AND payload->>'transactionId'='${o.id}';`)
      + '/' + sql(`SELECT count(*) FROM public.payment_refunds WHERE transaction_id='${o.id}';`)).toMatch(kind === 'card' ? /\/1$/ : /^1\//);
  });
});

describe('the hourly limit of recorded refunds', () => {
  process.env.RATE_LIMIT_TEST_MODE = 'true';
  const refund = (o: Order, amount: number) => refundV1(new NextRequest(`http://localhost/api/v1/payments/${o.id}/refund`,
    { method: 'POST', body: JSON.stringify({ amount, bank_transfer_sent: true }) }), { params: Promise.resolve({ id: o.id }) });
  const fill = async (count: number) => {
    const { actionType, maxRequests, windowMinutes } = RATE_LIMITS.ADMIN_REFUND;
    for (let i = 0; i < count; i++) await takeRateLimitSlot(actionType, maxRequests, windowMinutes, h.admin);
  };
  const age = (o: Order, seconds: number) => sql(`UPDATE public.transfer_refunds SET created_at=now()-interval '${seconds} seconds' WHERE transaction_id='${o.id}';`);

  it('used up: a repeat after 9 minutes answers the first refund, after 11 minutes it is refused', async () => {
    const o = await order({ transfer: true });
    const first = (await (await refund(o, 1000)).json()).data;
    await fill(9);
    age(o, 540);
    const again = await refund(o, 1000);
    expect(again.status).toBe(200);
    expect((await again.json()).data.refund.id).toBe(first.refund.id);
    age(o, 660);
    expect((await refund(o, 1000)).status).toBe(429);
    expect(row(o).refunded_amount).toBe(1000);
  });
  it('a repeat that reaches the database after the repeat window needs a free slot', async () => {
    const o = await order({ transfer: true });
    await refund(o, 1000);
    await fill(9);
    age(o, 599);
    h.beforeRpc = async name => { if (name === 'record_transfer_refund') await pause(2000); };
    expect((await refund(o, 1000)).status).toBe(429);
    expect(row(o).refunded_amount).toBe(1000);
  });
  it('a refused amount takes no slot', async () => {
    const o = await order({ transfer: true });
    await fill(9);
    expect((await refund(o, 20000)).status).toBeGreaterThanOrEqual(400);
    expect((await refund(o, 1000)).status).toBe(200);
  });
  it('without a slot the database records nothing', async () => {
    const o = await order({ transfer: true });
    const { data } = await (await db()).rpc('record_transfer_refund', { p_transaction_id: o.id, p_admin_id: h.admin,
      p_actor: { type: 'user', id: h.admin }, p_source: 'api', p_request_tag: o.id });
    expect(data).toEqual({ success: false, error: 'limit_required' });
    expect(row(o).refunded_amount).toBe(0);
  });
});
