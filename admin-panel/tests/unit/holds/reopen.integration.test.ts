/** A buyer's own hold never stands in their way when they come back to the same checkout. */
import './mocks';
import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { complete, coupon, db, embed, holds, mail, network, openCheckout, pay, product, sessions, visitor } from '../../helpers/shop-checkout';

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

  it('ends a session with a per-person code within 60 minutes', async () => {
    const { course, code } = await coded({ usage_limit_global: null });
    const opened = await openCheckout({ productId: course.id, couponCode: code.code, email: mail('hour') });
    expect(minutesLeft(opened.body.checkoutSessionId)).toBeLessThanOrEqual(60);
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
