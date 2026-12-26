/** A payment made without the checkout form is flagged; answers change only before payment. */
import '../holds/mocks';
import { describe, expect, it, vi } from 'vitest';
import { coupon, db, mail, network, openCheckout, orderOf, pay, sessions, visitor } from '../../helpers/shop-checkout';
import { account, buyerValues, days, item, profileOf, reopen, settle } from './shop';

vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));

type Details = { details_missing?: boolean; missing_modules?: string[] };
const missing = (order: { order_details: unknown }) => (order.order_details as Details | null)?.missing_modules ?? [];
const fields = [{ id: 'domain', type: 'text', label: 'Domain', required: true, max_length: 100 }];

async function start(values: Record<string, unknown> = {}) {
  visitor.ip = network();
  const course = await item(values), email = mail('buyer');
  const opened = await openCheckout({ productId: course.id, email });
  return { course, email, opened, sessionId: opened.body.checkoutSessionId as string };
}

describe('a payment without the form', () => {
  it('grants access and flags the order of a product without a checkout profile', async () => {
    const s = await start();
    const order = await settle(s.sessionId, s.email);
    expect(order.status).toBe('completed');
    expect(missing(order)).toEqual(['form']);
    expect((order.order_details as Details).details_missing).toBe(true);
    await account(s.email);
    expect(days(s.email, s.course.id)).toBeNull();
  });

  it('keeps the flag when the buyer details are filled in from Stripe afterwards', async () => {
    const s = await start();
    await settle(s.sessionId, s.email);
    const filled = await db.rpc('set_payment_order_buyer', { p_buyer: { first_name: 'Ann' }, p_session_id: s.sessionId, p_only_if_missing: true });
    expect(filled.data).toBe(1);
    expect(missing(await orderOf(s.sessionId))).toEqual(['form']);
  });

  it('flags nothing for an ordinary payment with the form', async () => {
    const s = await start();
    expect((await pay(s.opened, s.course.id, s.email)).status).toBe(200);
    expect(missing(await settle(s.sessionId, s.email))).toEqual([]);
  });

  it('flags nothing when a declined card is followed by another code and Pay', async () => {
    const s = await start();
    const code = await coupon(s.course.id, { usage_limit_global: null });
    await pay(s.opened, s.course.id, s.email);
    const again = await reopen(s.opened, { productId: s.course.id, email: s.email, couponCode: code.code });
    expect((await pay(again, s.course.id, s.email)).status).toBe(200);
    expect(missing(await settle(again.body.checkoutSessionId, s.email))).toEqual([]);
  });

  it('flags nothing for a profile order saved with Pay', async () => {
    const s = await start({ checkout_profile: profileOf({ required: false }) });
    expect((await pay(s.opened, s.course.id, s.email, buyerValues(s.email, 1))).status).toBe(200);
    expect(missing(await settle(s.sessionId, s.email))).toEqual([]);
  });

  it('flags nothing for an order of a checkout without the mark (embed, earlier orders)', async () => {
    const s = await start();
    const { metadata } = await orderOf(s.sessionId);
    const rest = Object.fromEntries(Object.entries(metadata as Record<string, unknown>).filter(([key]) => key !== 'checkout_holds'));
    await db.from('payment_transactions').update({ metadata: rest as never }).eq('session_id', s.sessionId);
    expect(missing(await settle(s.sessionId, s.email))).toEqual([]);
  });
});

describe('answers after payment', () => {
  it('refuses a change once the order is no longer pending', async () => {
    const s = await start({ custom_checkout_fields: fields });
    expect(await pay(s.opened, s.course.id, s.email, { customFieldValues: { domain: 'first.pl' } })).toMatchObject({ status: 200 });
    await settle(s.sessionId, s.email);
    sessions.get(s.sessionId)!.status = 'open';
    const late = await pay(s.opened, s.course.id, s.email, { customFieldValues: { domain: 'second.pl' } });
    expect(late).toMatchObject({ status: 409, body: { code: 'details_not_saved' } });
    expect((await orderOf(s.sessionId)).custom_field_values).toMatchObject({ domain: 'first.pl' });
  });
});
