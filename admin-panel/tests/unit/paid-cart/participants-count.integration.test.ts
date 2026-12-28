/** The participant list and the number of seats follow the cart that was paid. */
import '../holds/mocks';
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ORIGIN, db, mail, network, openCheckout, orderOf, pay, sessions, visitor } from '../../helpers/shop-checkout';
import { account, buyerValues, days, item, bump, people, profileOf, reopen, settle } from './shop';
import { buildParticipantsLink } from '@/lib/orders/participants-token';

vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));

type Details = { quantity?: { value: number }; participants?: { people: unknown[] }; buyer?: unknown };
const detailsOf = async (sessionId: string) => (await orderOf(sessionId)).order_details as Details;

async function start(quantity: number, profile = profileOf(), extra: Record<string, unknown> = {}) {
  visitor.ip = network();
  const course = await item({ checkout_profile: profile }), email = mail('buyer');
  // A guest who has not typed an address yet keeps the session through every cart change.
  const body = { productId: course.id, quantity, ...extra };
  return { course, email, body, opened: await openCheckout(body) };
}

describe('participants follow the paid cart', () => {
  it('drops the list and records one seat when the cart shrank before payment', async () => {
    const s = await start(5);
    const addon = await bump(s.course.id, null);
    const opened = await openCheckout({ ...s.body, bumpProductIds: [addon.id] });
    const list = people(5);
    expect((await pay(opened, s.course.id, s.email, buyerValues(s.email, 5, list))).status).toBe(200);
    expect((await reopen(opened, { ...s.body, quantity: 1, bumpProductIds: [addon.id] })).body.clientSecret).toBe(opened.body.clientSecret);
    const order = await settle(opened.body.checkoutSessionId, s.email);
    const details = order.order_details as Details;
    expect(details.quantity?.value).toBe(1);
    expect(details.participants).toBeUndefined();
    expect(details.buyer).toBeTruthy();
    const member = (list[0] as { email: string }).email;
    await account(member);
    await account(s.email);
    expect(days(member, addon.id)).toBeUndefined();
    expect(days(s.email, addon.id)).toBeNull();
  });

  it('keeps the list the buyer saved after raising the quantity', async () => {
    const s = await start(3);
    expect((await reopen(s.opened, { ...s.body, quantity: 5 })).status).toBe(200);
    expect((await pay(s.opened, s.course.id, s.email, buyerValues(s.email, 5, people(5)))).status).toBe(200);
    const order = await settle(s.opened.body.checkoutSessionId, s.email);
    expect((order.order_details as Details).participants?.people).toHaveLength(5);
  });

  it('keeps the list when only an add-on changes and the quantity stays', async () => {
    const s = await start(3);
    const addon = await bump(s.course.id, null);
    await pay(s.opened, s.course.id, s.email, buyerValues(s.email, 3, people(3)));
    expect((await reopen(s.opened, { ...s.body, bumpProductIds: [addon.id] })).status).toBe(200);
    expect((await detailsOf(s.opened.body.checkoutSessionId)).participants?.people).toHaveLength(3);
  });

  it('counts the quantity of the older cart version when Stripe charged that one', async () => {
    const s = await start(3);
    const sessionId = s.opened.body.checkoutSessionId;
    await pay(s.opened, s.course.id, s.email, buyerValues(s.email, 3, people(3)));
    await reopen(s.opened, { ...s.body, quantity: 4 });
    const charged = structuredClone(sessions.get(sessionId)!);
    await reopen(s.opened, { ...s.body, quantity: 2 });
    const details = (await settle(sessionId, s.email, charged)).order_details as Details;
    expect(details.quantity?.value).toBe(4);
    expect(details.participants).toBeUndefined();
  });

  it('asks for as many people as were paid when the list comes later', async () => {
    const s = await start(4, profileOf({ allow_later: true }));
    const order = await settle(s.opened.body.checkoutSessionId, s.email);
    const { POST } = await import('@/app/api/orders/participants/route');
    const token = new URL(buildParticipantsLink(order.id, 'en', ORIGIN).url).searchParams.get('token');
    const submit = (count: number) => POST(new NextRequest(`${ORIGIN}/api/orders/participants`, { method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ orderId: order.id, token, people: people(count) }) }));
    expect((await submit(1)).status).toBe(422);
    expect((await submit(4)).status).toBe(200);
    expect((await db.from('payment_transactions').select('participants_completed_at').eq('id', order.id).single()).data!.participants_completed_at).toBeTruthy();
  });
});
