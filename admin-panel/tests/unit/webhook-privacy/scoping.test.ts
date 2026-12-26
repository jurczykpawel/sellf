/** A webhook for selected products gets those products only; shop-wide events reach it as before. */
import { randomUUID } from 'node:crypto';
import { db, endpoint, makeProduct, sql, tag } from './shop';
import { beforeAll, describe, expect, it } from 'vitest';
import { WebhookService } from '@/lib/services/webhook-service';

const EVENTS = ['refund.issued', 'lead.captured', 'payout.reserved', 'payout.paid', 'payout.cancelled', 'import.completed', 'order.placed', 'product.deleted'];
let courseA: string, courseB: string;

beforeAll(async () => { courseA = (await makeProduct()).id; courseB = (await makeProduct()).id; });

async function hooks() {
  const all = await endpoint(EVENTS);
  const onlyA = await endpoint(EVENTS, { product_filter_mode: 'selected' });
  const linked = await (await db()).from('webhook_endpoint_products').insert({ webhook_endpoint_id: onlyA.id, product_id: courseA });
  if (linked.error) throw linked.error;
  const got = () => [all, onlyA].map(hook => hook.receiver.requests.map(request => JSON.parse(request.raw).event));
  return { all, onlyA, got };
}

describe('events and webhooks for selected products', () => {
  it.each(['refund.issued', 'lead.captured'])('%s without a product reaches only webhooks for all products', async event => {
    const { got } = await hooks();
    await WebhookService.trigger(event, { customer: {}, refund: { stripeRefundId: `re_${tag()}` } });
    expect(got()).toEqual([[event], []]);
  });

  it.each(['payout.reserved', 'payout.paid', 'payout.cancelled', 'import.completed'])('%s is shop-wide and reaches both', async event => {
    const { got } = await hooks();
    await WebhookService.trigger(event, { product: null }, undefined, undefined, `shop:${tag()}`);
    expect(got()).toEqual([[event], [event]]);
  });

  it('keeps an order with a selected and another course, and a deleted selected product', async () => {
    const { onlyA, got } = await hooks();
    await WebhookService.trigger('order.placed', { order: { orderId: randomUUID() } }, undefined, [courseB, courseA]);
    await WebhookService.trigger('order.placed', { order: { orderId: randomUUID() } }, undefined, [courseB]);
    // product.deleted carries the links saved before the delete removed them.
    await WebhookService.trigger('product.deleted', { product: {} }, undefined, undefined, `gone:${tag()}`, [onlyA.id]);
    expect(got()).toEqual([['order.placed', 'order.placed', 'product.deleted'], ['order.placed', 'product.deleted']]);
  });
});

it('does not create a second purchase.completed delivery when fulfilment runs again', async () => {
  const { fulfillPaidOrder } = await import('@/lib/services/fulfill-paid-order');
  const hook = await endpoint(['purchase.completed']);
  const id = randomUUID(), pi = `pi_${tag()}`, email = `again-${tag()}@example.com`;
  sql(`INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,payment_provider,paid_at)
    VALUES('${id}','${courseA}','${email}','${pi}','${pi}',2000,'USD','completed','stripe',now());`);
  try {
    const run = async () => fulfillPaidOrder({ supabase: await db(), transactionId: id, provider: { kind: 'stripe', sessionId: pi, paymentIntentId: pi },
      productId: courseA, customerEmail: email, amount: 2000, currency: 'USD', isGuest: true } as never);
    await run();
    sql(`UPDATE public.payment_transactions SET fulfillment_pending=true WHERE id='${id}';`);
    await run();
    expect(hook.receiver.requests).toHaveLength(1);
    expect(sql(`SELECT count(*) FROM public.webhook_logs WHERE endpoint_id='${hook.id}';`)).toBe('1');
  } finally { sql(`DELETE FROM public.payment_transactions WHERE id='${id}';`); }
});
