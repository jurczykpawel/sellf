import { expect, it, vi } from 'vitest';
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

/** Claims the database refused, such as those of an order held by another attempt. */
function countRefusedClaims() {
  const send = globalThis.fetch;
  let refused = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
    const response = await send(...args);
    if (!response.ok && String(args[0]).includes('claim_order_fulfillment')) refused++;
    return response;
  });
  return () => refused;
}

const enterTogether = (order: Awaited<ReturnType<typeof paidOrder>>) =>
  Promise.all([order.webhook(), order.intent(), order.verify(), order.verifyIntent()]);
const pageStatus = (result: Awaited<ReturnType<Awaited<ReturnType<typeof paidOrder>>['verify']>>) => mapVerifiedPaymentToStatus(result).paymentStatus;

it.each(['webhook', 'intent', 'verify', 'verifyIntent'] as const)('one delivery when %s enters fulfillment first', async first => {
  const order = await paidOrder();
  const busy = countRefusedClaims();
  const finish = await pauseDuringFulfillment<unknown>(order[first]);
  const others = enterTogether(order);
  try {
    await expect.poll(busy, { timeout: 5000 }).toBeGreaterThanOrEqual(4);
    expect.soft(sinks.issue).not.toHaveBeenCalled();
  } finally {
    await finish();
  }
  const [session, intent, page, intentPage] = await others;
  expect([session, intent]).toEqual([200, 200]);
  expect([page, intentPage].map(pageStatus)).toEqual(['magic_link_sent', 'magic_link_sent']);
  await order.checkDelivery();
});

it('a waiting event finishes the order after the first attempt fails', async () => {
  const order = await paidOrder();
  const busy = countRefusedClaims();
  const finish = await pauseDuringFulfillment(order.webhook);
  const { data: owner } = await db.from('payment_transactions').select('fulfillment_claimed_at').eq('id', order.id).single().throwOnError();
  interruptWrite(order.session.id, `OLD.fulfillment_claimed_at = '${owner.fulfillment_claimed_at}' AND NOT NEW.fulfillment_pending`);
  const waiting = order.intent();
  try {
    await expect.poll(busy, { timeout: 5000 }).toBeGreaterThanOrEqual(1);
  } finally {
    expect(await finish()).toBe(500);
  }
  expect(await waiting).toBe(200);
  await order.checkDelivery();
});

it('asks for redelivery and keeps the page pending when the first attempt outlasts the wait', async () => {
  const order = await paidOrder();
  const finish = await pauseDuringFulfillment(order.webhook);
  try {
    const [session, intent, page, intentPage] = await enterTogether(order);
    expect.soft([session, intent]).toEqual([500, 500]);
    expect.soft([page, intentPage].map(pageStatus)).toEqual(['received', 'received']);
    expect.soft(sinks.issue).not.toHaveBeenCalled();
  } finally {
    expect(await finish()).toBe(200);
  }
  expect(await order.webhook()).toBe(200);
  await order.checkDelivery();
});

it('does not wait when claiming fails for another reason than an attempt in progress', async () => {
  const order = await paidOrder();
  const refused = countRefusedClaims();
  const restore = interruptWrite(order.session.id, 'OLD.fulfillment_claimed_at IS NULL AND NEW.fulfillment_claimed_at IS NOT NULL');
  expect(await order.webhook()).toBe(500);
  expect(refused()).toBe(1);
  restore();
  expect(await order.webhook()).toBe(200);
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
