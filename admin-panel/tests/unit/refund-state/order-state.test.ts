/** A disputed order stays disputed, and a full refund ends what the current owner of the order holds. */
import { randomUUID } from 'node:crypto';
import { account, administrator, db, deliver, fakeStripe, held, order, pause, row, serviceRole, session, sql, type Order } from './shop';
import { beforeAll, describe, expect, it } from 'vitest';
import { revokeTransactionAccess } from '@/lib/services/access-revocation';

beforeAll(async () => { await administrator(); });

const dispute = (o: Order, id: string, status: string) => sql(`${serviceRole}
  SELECT public.apply_payment_dispute('${o.id}','${id}','${status}',${status === 'won' || status === 'lost'},'fraudulent',10000,'PLN',now());`);

describe('a disputed order', () => {
  async function disputed() {
    const stripe = fakeStripe(), o = await order();
    stripe.pay(o.pi);
    const made = stripe.refund(o.pi, 2000);
    expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
    dispute(o, `dp_${o.pi}`, 'needs_response');
    return { stripe, o, made };
  }
  it('stays disputed after another event of a partial refund, with the amount kept', async () => {
    const { o, made } = await disputed();
    expect(await deliver('refund.updated', made)).toBe(200);
    expect(row(o)).toMatchObject({ status: 'disputed', refunded_amount: 2000, refund_id: made.id });
  });
  it('stays disputed when the partial refund fails', async () => {
    const { o, made } = await disputed();
    made.status = 'failed';
    expect(await deliver('refund.failed', made)).toBe(200);
    expect(row(o)).toMatchObject({ status: 'disputed', refunded_amount: 0, refund_id: made.id });
  });
  it('records a further partial refund and stays disputed', async () => {
    const { stripe, o } = await disputed();
    stripe.refund(o.pi, 1000);
    expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
    expect(row(o)).toMatchObject({ status: 'disputed', refunded_amount: 3000 });
  });
  it('becomes refunded and loses the access when the seller returns the whole amount', async () => {
    const { stripe, o } = await disputed();
    stripe.refund(o.pi, 8000);
    expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
    expect(row(o)).toMatchObject({ status: 'refunded', refunded_amount: 10000 });
    expect(held(o)).toBe(0);
  });
  it('keeps the partial refund and the access after the seller wins', async () => {
    const { o, made } = await disputed();
    await deliver('refund.updated', made);
    dispute(o, `dp_${o.pi}`, 'won');
    expect(row(o)).toMatchObject({ status: 'partially_refunded', refunded_amount: 2000 });
    expect(held(o)).toBe(3);
  });
});

describe('a guest signing in while the order is refunded', () => {
  const confirm = (user: string) => `UPDATE auth.users SET email_confirmed_at=now() WHERE id='${user}';`;

  it('full refund arriving during the first sign-in leaves no access', async () => {
    const stripe = fakeStripe(), o = await order({ guest: true });
    stripe.pay(o.pi);
    const user = await account(o.email, false);
    const claim = session();
    await claim.send(`BEGIN; ${confirm(user)}`);
    stripe.refund(o.pi, 10000);
    const delivery = deliver('charge.refunded', stripe.charge(o.pi));
    await pause(1500);
    await claim.send('COMMIT;');
    await claim.end();
    expect(await delivery).toBe(200);
    expect(row(o).status).toBe('refunded');
    expect(held(o)).toBe(0);
  });

  it('sign-in starting before the full refund is stored waits for it and grants nothing', async () => {
    const o = await order({ guest: true });
    const user = await account(o.email, false);
    const refund = session(), claim = session();
    await refund.send(`BEGIN; UPDATE public.payment_transactions SET status='refunded',refunded_amount=amount WHERE id='${o.id}';`);
    const claimed = claim.send(`BEGIN; ${confirm(user)}`);
    await pause(1500);
    await refund.send('COMMIT;');
    await refund.end();
    await claimed;
    // The revocation that follows the stored refund runs while the sign-in is still open.
    expect((await revokeTransactionAccess(await db(), { transactionId: o.id, productId: o.product, sessionId: o.pi })).success).toBe(true);
    await claim.send('COMMIT;');
    await claim.end();
    expect(held(o)).toBe(0);
  });

  it('partial refund arriving during the first sign-in keeps the access', async () => {
    const stripe = fakeStripe(), o = await order({ guest: true });
    stripe.pay(o.pi);
    const user = await account(o.email, false);
    const claim = session();
    await claim.send(`BEGIN; ${confirm(user)}`);
    stripe.refund(o.pi, 2000);
    const delivery = deliver('charge.refunded', stripe.charge(o.pi));
    await pause(1500);
    await claim.send('COMMIT;');
    await claim.end();
    expect(await delivery).toBe(200);
    expect(held(o)).toBe(3);
  });

  it('the access of another paid order of the same product stays', async () => {
    const stripe = fakeStripe(), o = await order({ guest: true });
    stripe.pay(o.pi);
    const user = await account(o.email);
    const second = randomUUID();
    sql(`BEGIN; INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,pricing_snapshot_version,paid_at)
      VALUES('${second}','${o.bump}','${user}','${o.email}',2000,'PLN','completed','bank_transfer',1,now());
      SELECT set_config('sellf.paid_order','${second}',true);
      SELECT public.grant_product_and_bundle_components('${user}','${o.bump}',NULL,'${second}'); COMMIT;`);
    stripe.refund(o.pi, 10000);
    expect(await deliver('charge.refunded', stripe.charge(o.pi))).toBe(200);
    expect(sql(`SELECT string_agg(product_id::text,',') FROM public.user_product_access WHERE user_id='${user}';`)).toBe(o.bump);
  });
});
