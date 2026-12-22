import { expect, it } from 'vitest';
import { db, interruptWrite, paidOrder, sinks } from './paid-order-fixture';
import { mapVerifiedPaymentToStatus } from '@/lib/payment/verify-payment';

/** Pause only the next Stripe dispute lookup, after the attempt has entered fulfillment. */
async function pauseDuringFulfillment<T>(start: () => Promise<T>) {
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  sinks.disputes.mockImplementationOnce(async () => {
    entered.resolve();
    await resume.promise;
    return { data: [] };
  });
  const result = start();
  await Promise.race([entered.promise, result.then(() => { throw new Error('Did not reach fulfillment'); })]);
  return async () => { resume.resolve(); return result; };
}

it.each(['webhook', 'intent', 'verify', 'verifyIntent'] as const)('one delivery when %s enters fulfillment first', async first => {
  const order = await paidOrder();
  const finish = await pauseDuringFulfillment<unknown>(order[first]);
  try {
    const [session, intent, page, intentPage] = await Promise.all([order.webhook(), order.intent(), order.verify(), order.verifyIntent()]);
    expect.soft([session, intent]).toEqual([500, 500]);
    for (const result of [page, intentPage]) expect.soft(mapVerifiedPaymentToStatus(result).paymentStatus).toBe('received');
    expect.soft(sinks.issue).not.toHaveBeenCalled();
  } finally {
    await finish();
  }
  expect(sinks.purchase).toHaveBeenCalledOnce();
  expect(await order.webhook()).toBe(200);
  expect(await order.intent()).toBe(200);
  expect(mapVerifiedPaymentToStatus(await order.verify()).paymentStatus).toBe('magic_link_sent');
  await order.checkDelivery();
});

it('can immediately finish after an interrupted final write without repeating deliveries', async () => {
  const order = await paidOrder();
  const restore = interruptWrite(order.session.id, 'OLD.fulfillment_pending AND NOT NEW.fulfillment_pending');
  expect(await order.webhook()).toBe(500);
  expect(sinks.issue).toHaveBeenCalledOnce();
  expect(sinks.purchase).not.toHaveBeenCalled();
  restore();
  expect(await order.intent()).toBe(200);
  await order.checkDelivery();
});

it('recovers an abandoned claim and a late worker cannot close or release the next attempt', async () => {
  const order = await paidOrder();
  const finishStale = await pauseDuringFulfillment(order.webhook);
  try {
    await db.from('payment_transactions').update({ fulfillment_claimed_at: new Date(0).toISOString() }).eq('id', order.id).throwOnError();
    const finishOwner = await pauseDuringFulfillment(order.intent);
    try {
      expect(await finishStale()).toBe(500);
      expect(sinks.purchase).not.toHaveBeenCalled();
      expect(await order.webhook()).toBe(500);
    } finally {
      expect(await finishOwner()).toBe(200);
    }
  } finally {
    await finishStale();
  }
  await order.checkDelivery();
});
