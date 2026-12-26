/** Refunds and disputes of payments that have no order yet: held for the seller, or not stored. */
import { account, administrator, db, deliver, fakeStripe, h, pause, product, row, serviceRole, session, sql } from './shop';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { listPaymentsNeedingReconciliation, recordHeldPayment } from '@/lib/stripe/payment-reconciliation';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';

beforeEach(async () => { await administrator(); });

async function held() {
  const stripe = fakeStripe(), pi = `pi_${randomUUID().replaceAll('-', '')}`, productId = product('Held'), email = `held-${pi}@example.com`;
  stripe.pay(pi, 8000, { product_id: productId });
  await recordHeldPayment(await db(), { productId, sessionId: pi, paymentIntentId: pi, amount: 8000, currency: 'PLN', customerEmail: email, eventType: 'payment_intent.succeeded' }, 'price_changed');
  const user = await account(email);
  // The price is back to what was paid, so a later completion accepts the payment.
  sql(`UPDATE public.products SET price=80 WHERE id='${productId}';`);
  const complete = `SELECT public.process_stripe_payment_completion_with_bump('${pi}','${productId}','${email}',8000,'PLN','${pi}','${user}');`;
  return { stripe, pi, productId, user, complete };
}
const record = (pi: string) => JSON.parse(sql(`SELECT details FROM public.admin_actions WHERE target_id='${pi}';`));
const orders = (productId: string) => JSON.parse(sql(`SELECT coalesce(json_agg(json_build_object('status',status)),'[]') FROM public.payment_transactions WHERE product_id='${productId}';`));
const access = (user: string, productId: string) => Number(sql(`SELECT count(*) FROM public.user_product_access WHERE user_id='${user}' AND product_id='${productId}';`));
const complete = (statement: string) => JSON.parse(sql(`${serviceRole} ${statement}`).split('\n').pop()!);

describe('a payment held for the seller', () => {
  it('after a partial refund it is not completed and stays on the list with the returned amount', async () => {
    const x = await held();
    x.stripe.refund(x.pi, 2000);
    expect(await deliver('charge.refunded', x.stripe.charge(x.pi))).toBe(200);
    expect(complete(x.complete).success).toBe(false);
    expect(orders(x.productId)).toEqual([]);
    const listed = (await listPaymentsNeedingReconciliation(await db())).find(p => p.paymentId === x.pi);
    expect(listed).toMatchObject({ amount: 8000, refundedAmount: 2000 });
  });
  it('after a full refund it leaves the list and is never completed', async () => {
    const x = await held();
    x.stripe.refund(x.pi, 8000);
    expect(await deliver('charge.refunded', x.stripe.charge(x.pi))).toBe(200);
    expect(await deliver('charge.refunded', x.stripe.charge(x.pi))).toBe(200);
    expect(record(x.pi)).toMatchObject({ resolution: 'refunded', refunded_amount: 8000 });
    expect(complete(x.complete).success).toBe(false);
    expect(orders(x.productId)).toEqual([]);
  });
  it('keeps a dispute written while the full refund is being recorded', async () => {
    const x = await held();
    const other = session();
    await other.send(`${serviceRole} BEGIN; SELECT public.record_held_payment_dispute('${x.pi}','{"id":"dp_${x.pi}","status":"needs_response","closed":false,"amount":8000,"currency":"PLN","reason":"fraudulent","created":"2026-12-22T10:00:00Z","event_created":"2026-12-22T10:00:00Z"}');`);
    x.stripe.refund(x.pi, 8000);
    const delivery = deliver('charge.refunded', x.stripe.charge(x.pi));
    await pause(1500);
    await other.send('COMMIT;');
    await other.end();
    expect(await delivery).toBe(200);
    expect(record(x.pi)).toMatchObject({ resolution: 'refunded', dispute_open: true });
    expect(record(x.pi).disputes[`dp_${x.pi}`]).toBeTruthy();
  });
  it('completed by the buyer while the full refund arrives ends refunded and without access', async () => {
    const x = await held();
    const buyer = session();
    await buyer.send(`${serviceRole} BEGIN; ${x.complete}`);
    x.stripe.refund(x.pi, 8000);
    const delivery = deliver('charge.refunded', x.stripe.charge(x.pi));
    await pause(1500);
    await buyer.send('COMMIT;');
    await buyer.end();
    // Stripe redelivers an event that was not accepted.
    if (await delivery !== 200) expect(await deliver('charge.refunded', x.stripe.charge(x.pi))).toBe(200);
    expect(record(x.pi).order_number).toBeTruthy();
    expect(orders(x.productId)).toEqual([{ status: 'refunded' }]);
    expect(access(x.user, x.productId)).toBe(0);
  });
});

describe('an online payment of a transfer order that is not stored yet', () => {
  async function quickPay(marker?: string) {
    const stripe = fakeStripe(), id = randomUUID(), pi = `pi_${id.replaceAll('-', '')}`, cs = `cs_${id.replaceAll('-', '')}`;
    const productId = product('Pay link'), email = `pay-${id}@example.com`, user = await account(email);
    sql(`${serviceRole}
      INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,pricing_snapshot_version)
        VALUES('${id}','${productId}','${user}','${email}',8000,'PLN','awaiting_payment','bank_transfer',1);
      INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,discounted_total,currency,product_name)
        VALUES('${id}','${productId}','main_product',1,80,80,80,'PLN','Pay link');`);
    const attempt = JSON.parse(sql(`${serviceRole} SELECT public.open_order_payment_attempt('${id}','settle',8000,'PLN',now()+interval '30 minutes',now());`).split('\n').pop()!).id;
    sql(`${serviceRole} SELECT public.attach_order_payment_session('${attempt}','${cs}','https://example.com/checkout');`);
    const metadata = { sellf_payment_attempt: attempt, sellf_order: id, sellf_instance: marker ?? await getStripeInstanceId() };
    stripe.pay(pi, 8000, metadata);
    const session = { id: cs, object: 'checkout.session', payment_status: 'paid', payment_intent: pi, amount_total: 8000, metadata };
    return { stripe, o: { id }, pi, user, productId, pay: () => deliver('checkout.session.completed', session) };
  }

  it('a full refund arriving first is asked for again and ends the order, access and licenses', async () => {
    const x = await quickPay();
    x.stripe.refund(x.pi, 8000);
    expect(await deliver('charge.refunded', x.stripe.charge(x.pi))).toBe(500);
    expect(await x.pay()).toBe(200);
    expect(await deliver('charge.refunded', x.stripe.charge(x.pi))).toBe(200);
    expect(row(x.o).status).toBe('refunded');
    expect(access(x.user, x.productId)).toBe(0);
  });
  it('a dispute arriving first is asked for again and suspends the access', async () => {
    const x = await quickPay();
    const dispute = { id: `dp_${x.pi}`, object: 'dispute', charge: `ch_${x.pi}`, payment_intent: x.pi, status: 'needs_response', amount: 8000, currency: 'pln', reason: 'fraudulent', created: Math.floor(Date.now() / 1000) };
    x.stripe.state.disputes.set(dispute.id, dispute);
    expect(await deliver('charge.dispute.created', dispute)).toBe(500);
    expect(await x.pay()).toBe(200);
    expect(await deliver('charge.dispute.created', dispute)).toBe(200);
    expect(row(x.o).status).toBe('disputed');
    expect(Number(sql(`SELECT count(*) FROM public.user_product_access WHERE user_id='${x.user}' AND (access_expires_at IS NULL OR access_expires_at>now());`))).toBe(0);
  });
  it('the payment of another installation is acknowledged', async () => {
    const x = await quickPay('0123456789abcdef0123456789abcdef');
    x.stripe.refund(x.pi, 8000);
    expect(await deliver('charge.refunded', x.stripe.charge(x.pi))).toBe(200);
    expect(row(x.o).status).toBe('awaiting_payment');
  });
  it('the refund of a second payment of the same order is acknowledged', async () => {
    const x = await quickPay();
    sql(`${serviceRole} SELECT public.admin_bank_transfer_order('${x.o.id}','mark-paid',8000,now(),'Paid by transfer','${h.admin}');`);
    expect(await x.pay()).toBe(200);
    const made = x.stripe.refunds(x.pi);
    expect(made).toHaveLength(1);
    expect(await deliver('charge.refunded', x.stripe.charge(x.pi))).toBe(200);
    expect(row(x.o).status).toBe('completed');
  });
});
