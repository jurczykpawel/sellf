/** A buyer's own hold never stands in their way when they come back to the same checkout. */
import './mocks';
import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { ORIGIN, complete, coupon, db, embed, holds, mail, network, openCheckout, pay, product, sessions, visitor } from '../../helpers/shop-checkout';

const quantity = { v: 1, modules: [{ id: 'quantity', min: 1, max: 10, mode: 'checkout' }] };
const onSale = (limit: number, values: Record<string, unknown> = {}) => product({ sale_price: 60, sale_quantity_limit: limit, ...values });
const bound = (opened: { body: any }) => ({ clientSecret: opened.body.clientSecret, bindingToken: opened.body.bindingToken });
const amount = (opened: { body: any }) => sessions.get(opened.body.checkoutSessionId)!.amount_subtotal;
const minutesLeft = (sessionId: string) => (sessions.get(sessionId)!.expires_at - Date.now() / 1000) / 60;

async function coded(values: Record<string, unknown> = {}) {
  visitor.ip = network();
  const course = await product({ embed_enabled: true });
  return { course, code: await coupon(course.id, values) };
}

describe('reloading the same checkout', () => {
  it('accepts the code at the storefront check and at opening while the left session is still held', async () => {
    const { course, code } = await coded();
    const base = { productId: course.id, couponCode: code.code, email: mail('left') };
    const opened = await openCheckout(base);
    expect((await pay(opened, course.id, base.email)).status).toBe(200);
    const { POST } = await import('@/app/api/coupons/verify/route');
    const verify = async (own: Record<string, unknown>) => (await POST(new NextRequest(`${ORIGIN}/api/coupons/verify`, { method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-forwarded-for': visitor.ip },
      body: JSON.stringify({ code: code.code, productId: course.id, email: base.email, ...own }) }))).json();
    expect((await verify(bound(opened))).valid).toBe(true);
    expect((await verify({})).valid).toBe(false);
    const again = await openCheckout({ ...base, ownSession: bound(opened) });
    expect(again.status).toBe(200);
    expect(again.body.checkoutSessionId).not.toBe(opened.body.checkoutSessionId);
    expect(amount(again)).toBe(amount(opened));
  });

  it('keeps the code of a buyer who reloads after "Pay" and pays again', async () => {
    const { course, code } = await coded();
    const base = { productId: course.id, couponCode: code.code, email: mail('card') };
    const opened = await openCheckout(base);
    expect((await pay(opened, course.id, base.email)).status).toBe(200);
    const again = await openCheckout({ ...base, ...bound(opened) });
    expect(again.status).toBe(200);
    expect((await pay(again, course.id, base.email)).status).toBe(200);
    expect(await holds('coupon_id', code.id)).toHaveLength(1);
  });

  // The request a page sends on its way out never arrives: the session it names is closed by the server.
  const leftAfterPay = async (course: { id: string }, base: Record<string, unknown> & { email: string }) => {
    const opened = await openCheckout(base);
    expect((await pay(opened, course.id, base.email)).status).toBe(200);
    return opened;
  };

  it('closes the left session, so the buyer pays with their own code again', async () => {
    const { course, code } = await coded();
    const base = { productId: course.id, couponCode: code.code, email: mail('lost') };
    const left = await leftAfterPay(course, base);
    const again = await openCheckout({ ...base, ownSession: bound(left) });
    expect((await pay(again, course.id, base.email)).status).toBe(200);
    expect(sessions.get(left.body.checkoutSessionId)!.status).toBe('expired');
    expect((await holds('coupon_id', code.id)).map(hold => hold.session_id)).toEqual([again.body.checkoutSessionId]);
  });

  it('gives the last sale unit back to the buyer of a left session', async () => {
    visitor.ip = network();
    const course = await onSale(1);
    const base = { productId: course.id, email: mail('lostunit') };
    const left = await leftAfterPay(course, base);
    const again = await openCheckout({ ...base, ownSession: bound(left) });
    expect(amount(again)).toBe(6000);
    expect((await pay(again, course.id, base.email)).status).toBe(200);
  });

  it('leaves a session that waits for the bank, with its hold', async () => {
    const { course, code } = await coded();
    const base = { productId: course.id, couponCode: code.code, email: mail('bank') };
    try {
      const left = await leftAfterPay(course, base);
      Object.assign(sessions.get(left.body.checkoutSessionId)!, {
        status: 'complete', payment_status: 'unpaid', payment_intent: { id: 'pi_waiting', status: 'processing' },
      });
      const again = await openCheckout({ ...base, ownSession: bound(left) });
      const orders = await db.from('payment_transactions').select('session_id,status').eq('product_id', course.id).throwOnError();
      expect(orders.data).toEqual([{ session_id: left.body.checkoutSessionId, status: 'pending' }]);
      expect(again).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_PENDING' } });
      expect((await holds('coupon_id', code.id)).map(hold => hold.session_id)).toEqual([left.body.checkoutSessionId]);
    } finally {
      await db.from('coupon_reservations').delete().eq('coupon_id', code.id).throwOnError();
      await db.from('payment_transactions').delete().eq('product_id', course.id).throwOnError();
      await db.from('coupons').delete().eq('id', code.id).throwOnError();
      await db.from('products').delete().eq('id', course.id).throwOnError();
    }
  });

  it('keeps the sale price of the last unit', async () => {
    visitor.ip = network();
    const course = await onSale(1);
    const base = { productId: course.id, email: mail('last') };
    const opened = await openCheckout(base);
    expect((await pay(opened, course.id, base.email)).status).toBe(200);
    const again = await openCheckout({ ...base, ...bound(opened) });
    expect(again.status).toBe(200);
    expect(amount(again)).toBe(6000);
  });

  it('lets the buyer take a second unit that is still free', async () => {
    visitor.ip = network();
    const course = await onSale(2, { checkout_profile: quantity });
    const base = { productId: course.id, email: mail('two') };
    const paid = (opened: { body: any }, count: number) => pay(opened, course.id, base.email, { moduleValues: { quantity: count } });
    const opened = await openCheckout(base);
    expect(await paid(opened, 1)).toMatchObject({ status: 200 });
    const more = await openCheckout({ ...base, ...bound(opened), quantity: 2 });
    expect(more.status).toBe(200);
    expect(await paid(more, 2)).toMatchObject({ status: 200 });
    expect((await holds('product_id', course.id)).map(h => h.sale_quantity)).toEqual([2]);
  });
});

describe('reopening the embed', () => {
  const open = (slug: string, code: string, email?: string) => embed({ productSlug: slug, couponCode: code, ...(email ? { email } : {}) });

  it('moves the hold to the newest session', async () => {
    const { course, code } = await coded();
    const email = mail('frame');
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const opened = await open(course.slug, code.code, email);
      expect(opened.status).toBe(200);
      ids.push(opened.body.sessionId);
    }
    expect(ids.map(id => sessions.get(id)!.status)).toEqual(['expired', 'expired', 'open']);
    expect((await holds('coupon_id', code.id)).map(h => h.session_id)).toEqual([ids[2]]);
  });

  it('keeps the hold of a session that is already paid', async () => {
    const { course, code } = await coded();
    const email = mail('paid');
    const first = await open(course.slug, code.code, email);
    sessions.get(first.body.sessionId)!.status = 'complete';
    expect((await open(course.slug, code.code, email)).status).toBe(400);
    expect((await holds('coupon_id', code.id)).map(h => h.session_id)).toEqual([first.body.sessionId]);
  });

  it('takes nothing over without an e-mail', async () => {
    const { course, code } = await coded();
    const first = await open(course.slug, code.code);
    expect(first.status).toBe(200);
    expect((await open(course.slug, code.code)).status).toBe(400);
    expect(sessions.get(first.body.sessionId)!.status).toBe('open');
  });
});

describe('what a hold takes', () => {
  it('frees the sale unit in the transaction that completes the payment', async () => {
    visitor.ip = network();
    const course = await onSale(2);
    const [a, b] = [mail('a'), mail('b')];
    const first = await openCheckout({ productId: course.id, email: a });
    expect((await pay(first, course.id, a)).status).toBe(200);
    expect((await complete(first.body.checkoutSessionId, a)).success).toBe(true);
    expect(await holds('product_id', course.id)).toEqual([]);
    const second = await openCheckout({ productId: course.id, email: b });
    expect(amount(second)).toBe(6000);
    expect((await pay(second, course.id, b)).status).toBe(200);
  });

  it('limits one network to five uses only for codes with a total limit', async () => {
    const { course, code } = await coded({ usage_limit_global: null });
    for (let i = 0; i < 8; i++) {
      const email = mail('webinar');
      const opened = await openCheckout({ productId: course.id, couponCode: code.code, email });
      expect((await pay(opened, course.id, email)).status).toBe(200);
    }
  });

  const perPerson = () => coded({ usage_limit_global: null });
  const expireHold = (sessionId: string) => db.from('coupon_reservations').update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq('session_id', sessionId).throwOnError();

  it('keeps the session and holds a per-person code for at most 60 minutes', async () => {
    const { course, code } = await perPerson();
    const base = { productId: course.id, email: mail('card') };
    const opened = await openCheckout(base);
    const withCode = await openCheckout({ ...base, couponCode: code.code, ...bound(opened) });
    expect(withCode.body.checkoutSessionId).toBe(opened.body.checkoutSessionId);
    expect((await pay(withCode, course.id, base.email)).status).toBe(200);
    const [hold] = await holds('coupon_id', code.id);
    expect((new Date(hold.expires_at).getTime() - Date.now()) / 60_000).toBeLessThanOrEqual(60);
    expect(minutesLeft(opened.body.checkoutSessionId)).toBeGreaterThan(60);
  });

  it('frees a left per-person code once its hold expired', async () => {
    const { course, code } = await perPerson();
    const base = { productId: course.id, couponCode: code.code, email: mail('other') };
    const left = await openCheckout(base);
    expect((await pay(left, course.id, base.email)).status).toBe(200);
    await expireHold(left.body.checkoutSessionId);
    visitor.ip = network();
    const next = await openCheckout(base);
    expect(next.status).toBe(200);
    expect((await pay(next, course.id, base.email)).status).toBe(200);
  });

  it('holds the second payment of one buyer whose first hold expired', async () => {
    const { course, code } = await perPerson();
    const base = { productId: course.id, couponCode: code.code, email: mail('twice') };
    const first = await openCheckout(base);
    expect((await pay(first, course.id, base.email)).status).toBe(200);
    await expireHold(first.body.checkoutSessionId);
    const second = await openCheckout(base);
    expect((await pay(second, course.id, base.email)).status).toBe(200);
    expect((await complete(first.body.checkoutSessionId, base.email)).success).toBe(true);
    expect(await complete(second.body.checkoutSessionId, base.email)).toMatchObject({ success: false, reconciliation_reason: 'coupon_not_redeemed' });
  });

  it('completes a late payment normally when nobody used the code meanwhile', async () => {
    const { course, code } = await perPerson();
    const base = { productId: course.id, couponCode: code.code, email: mail('late') };
    const opened = await openCheckout(base);
    expect((await pay(opened, course.id, base.email)).status).toBe(200);
    await expireHold(opened.body.checkoutSessionId);
    expect((await complete(opened.body.checkoutSessionId, base.email)).success).toBe(true);
  });

  it('locks the order before the code, as the payment does', async () => {
    const { course, code } = await coded();
    const opened = await openCheckout({ productId: course.id, couponCode: code.code, email: mail('lock') });
    const sessionId = opened.body.checkoutSessionId;
    // The payment side: holds the order row, then takes the code.
    const payment = spawn('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const locked = new Promise(resolve => payment.stdout.once('data', resolve));
    const exit = new Promise(resolve => payment.once('exit', resolve));
    payment.stdin.end(`BEGIN;
      SELECT 'locked' FROM public.payment_transactions WHERE session_id='${sessionId}' FOR UPDATE;
      SELECT pg_sleep(2);
      SELECT 'code' FROM public.coupons WHERE id='${code.id}' FOR UPDATE NOWAIT;
      COMMIT;`);
    await locked;
    const hold = db.rpc('hold_checkout_session', { p_session_id: sessionId, p_product_id: course.id, p_coupon_id: code.id, p_quantity: 1,
      p_unit_price: 100, p_currency: 'PLN', p_email: mail('lock'), p_source: `ip:${network()}`, p_expires_at: new Date(Date.now() + 3600_000).toISOString() }).then(r => r);
    expect(await exit).toBe(0);
    expect((await hold).error).toBeNull();
  });
});
