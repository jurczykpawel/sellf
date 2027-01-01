/** One use of a limited coupon belongs to one payment session, from "Pay" until that session ends. */
import './mocks';
import { describe, expect, it } from 'vitest';
import { complete, coupon, db, embed, holds, mail, network, openCheckout, orderOf, pay, product, sessions, visitor } from '../../helpers/shop-checkout';

async function setup(values: Record<string, unknown> = {}) {
  visitor.ip = network();
  const course = await product();
  const code = await coupon(course.id, values);
  const open = (email?: string) => openCheckout({ productId: course.id, couponCode: code.code, ...(email ? { email } : {}) });
  return { course, code, open };
}
const used = async (id: string) => (await db.from('coupons').select('current_usage_count').eq('id', id).single()).data!.current_usage_count;
const minutesLeft = (sessionId: string) => (sessions.get(sessionId)!.expires_at - Date.now() / 1000) / 60;

describe('coupon hold of a payment session', () => {
  it('gives the last use to the first of two open checkouts of one address (FA-16b9ef20)', async () => {
    const { course, open } = await setup();
    const email = mail('two');
    const first = await open(email), second = await open(email);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect((await pay(first, course.id, email)).status).toBe(200);
    expect(await pay(second, course.id, email)).toMatchObject({ status: 409, body: { code: 'coupon_unavailable' } });
  });

  it('holds a payment confirmed without "Pay" once the limit is reached (F-13ebb42362)', async () => {
    const { code, open } = await setup();
    const first = await open(), second = await open();
    expect((await complete(first.body.checkoutSessionId, mail('a'))).success).toBe(true);
    expect(await complete(second.body.checkoutSessionId, mail('b'))).toMatchObject({ success: false, reconciliation_reason: 'coupon_not_redeemed' });
    expect((await orderOf(second.body.checkoutSessionId)).status).toBe('pending');
    expect(await used(code.id)).toBe(1);
  });

  it('completes a session opened before the upgrade as before, with a note for the seller', async () => {
    const { open } = await setup();
    const first = await open(), second = await open();
    const order = await orderOf(second.body.checkoutSessionId);
    const metadata = { ...order.metadata };
    delete metadata.checkout_holds;
    await db.from('payment_transactions').update({ metadata }).eq('id', order.id);
    await complete(first.body.checkoutSessionId, mail('a'));
    expect((await complete(second.body.checkoutSessionId, mail('b'))).success).toBe(true);
    expect((await orderOf(second.body.checkoutSessionId)).metadata).toHaveProperty('coupon_not_redeemed');
  });

  it('keeps the code available while checkouts are only opened (F-bad756689d)', async () => {
    const { code, open } = await setup();
    for (let i = 0; i < 6; i++) expect((await open(mail('invented'))).status).toBe(200);
    expect(await holds('coupon_id', code.id)).toEqual([]);
    expect((await open(mail('real'))).status).toBe(200);
  });

  it('uses one use for a buyer who reloads five times and pays, for 60 minutes', async () => {
    const { course, code, open } = await setup();
    const email = mail('reload');
    let opened = await open(email);
    for (let i = 0; i < 5; i++) opened = await open(email);
    expect((await pay(opened, course.id, email)).status).toBe(200);
    expect((await pay(opened, course.id, email)).status).toBe(200);
    const held = await holds('coupon_id', code.id);
    expect(held).toHaveLength(1);
    expect(minutesLeft(opened.body.checkoutSessionId)).toBeLessThanOrEqual(60);
    expect(Math.abs(Date.parse(held[0].expires_at) - sessions.get(opened.body.checkoutSessionId)!.expires_at * 1000)).toBeLessThan(2000);
    expect((await complete(opened.body.checkoutSessionId, email)).success).toBe(true);
    expect(await used(code.id)).toBe(1);
    expect(await holds('coupon_id', code.id)).toEqual([]);
  });

  it('opens a new session when a limited code joins a longer one', async () => {
    visitor.ip = network();
    const { course, code } = await setup();
    const plain = await openCheckout({ productId: course.id, email: mail('long') });
    expect(minutesLeft(plain.body.checkoutSessionId)).toBeGreaterThan(61);
    const email = sessions.get(plain.body.checkoutSessionId)!.metadata.email;
    const coded = await openCheckout({ productId: course.id, email, couponCode: code.code, clientSecret: plain.body.clientSecret, bindingToken: plain.body.bindingToken });
    expect(coded.body.checkoutSessionId).not.toBe(plain.body.checkoutSessionId);
    expect(minutesLeft(coded.body.checkoutSessionId)).toBeLessThanOrEqual(60);
  });

  it('releases the use when the session is closed or loses the code', async () => {
    const { course, code, open } = await setup();
    const email = mail('release');
    const opened = await open(email);
    await pay(opened, course.id, email);
    const without = await openCheckout({ productId: course.id, email, clientSecret: opened.body.clientSecret, bindingToken: opened.body.bindingToken });
    expect(without.status).toBe(200);
    expect(await holds('coupon_id', code.id)).toEqual([]);

    const again = await open(email);
    await pay(again, course.id, email);
    await openCheckout({ productId: course.id, expireOnly: true, clientSecret: again.body.clientSecret, bindingToken: again.body.bindingToken });
    expect(await holds('coupon_id', code.id)).toEqual([]);
  });

  it('lets one network hold at most five uses of a code', async () => {
    const { course, open } = await setup({ usage_limit_global: 100 });
    const statuses = [];
    for (let i = 0; i < 6; i++) {
      const email = mail('net');
      statuses.push((await pay(await open(email), course.id, email)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 409]);
  });

  it('gives the last use to one of two parallel holds', async () => {
    const { course, code, open } = await setup();
    const opened = [await open(), await open()].map(({ body }) => body.checkoutSessionId);
    const hold = (session: string) => db.rpc('hold_checkout_session', { p_session_id: session, p_product_id: course.id, p_coupon_id: code.id, p_quantity: 1,
      p_unit_price: 100, p_currency: 'PLN', p_email: mail('par'), p_source: `ip:${network()}`, p_expires_at: new Date(Date.now() + 3600_000).toISOString() });
    const results = await Promise.all(opened.map(hold));
    expect(results.map(r => r.data?.ok).sort()).toEqual([false, true]);
    expect(await holds('coupon_id', code.id)).toHaveLength(1);
  });

  it('holds the use when the embedded session opens', async () => {
    const { course, code } = await setup();
    await db.from('products').update({ embed_enabled: true }).eq('id', course.id);
    const first = await embed({ productSlug: course.slug, couponCode: code.code, email: mail('embed') });
    expect(first.status).toBe(200);
    expect(minutesLeft(first.body.sessionId)).toBeLessThanOrEqual(60);
    expect(await holds('coupon_id', code.id)).toHaveLength(1);
    expect((await embed({ productSlug: course.slug, couponCode: code.code, email: mail('embed') })).status).toBe(400);
  });
});
