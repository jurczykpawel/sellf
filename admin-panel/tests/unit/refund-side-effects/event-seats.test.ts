/** A disputed event order keeps its seat until Stripe decides; meanwhile it gives no link and no CSV row. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { account, administrator, db, deliver, fakeStripe, h, product, sql } from '../refund-state/shop';
import { dispute, fullCardRefund } from './kit';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { participantRows } from '@/lib/events/presentation';

let actions: typeof import('@/lib/events/actions');
beforeAll(async () => {
  await administrator();
  vi.doMock('@/lib/actions/admin-auth', () => ({ withAdminAuth: (fn: (ctx: unknown) => unknown) => fn({ user: { id: h.admin } }) }));
  vi.doMock('@/lib/license/resolve', () => ({ resolveCurrentTier: async () => 'pro' }));
  vi.doMock('next-intl/server', () => ({ getLocale: async () => 'en', getTranslations: async () => (key: string) => key }));
  actions = await import('@/lib/events/actions');
});

function event() {
  const id = product('Side event');
  sql(`UPDATE public.products SET event_mode=true WHERE id='${id}';`);
  const session = (link: string) => {
    const sid = randomUUID(), tier = randomUUID();
    sql(`INSERT INTO public.product_sessions(id,product_id,starts_at,capacity,online_url) VALUES('${sid}','${id}','2099-06-01',1,'https://meet.invalid/${link}');
      INSERT INTO public.product_price_tiers(id,session_id,price,sort) VALUES('${tier}','${sid}',100,0);`);
    return { id: sid, tier };
  };
  return { product: id, session };
}

/** A paid seat of the buyer on one date. */
function seat(user: string, email: string, productId: string, date: { id: string; tier: string }) {
  const id = randomUUID(), pi = `pi_${id.replaceAll('-', '')}`;
  sql(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,pricing_snapshot_version,paid_at)
      VALUES('${id}','${productId}','${user}','${email}','${pi}','${pi}',10000,'PLN','completed',1,now());
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name,session_id,tier_id)
      VALUES('${id}','${productId}','main_product',1,100,100,'PLN','Side event','${date.id}','${date.tier}');
    INSERT INTO public.seat_reservations(session_id,tier_id,transaction_id,quantity,status,confirmed_at) VALUES('${date.id}','${date.tier}','${id}',1,'confirmed',now());
    BEGIN; SELECT set_config('sellf.paid_order','${id}',true);
    SELECT public.grant_product_and_bundle_components('${user}','${productId}',NULL,'${id}'); COMMIT;`);
  return { id, pi };
}

const links = (user: string, productId: string): string[] => JSON.parse(sql(`BEGIN;
  SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"${user}"}',true) \\g /dev/null
  SELECT public.my_event_sessions('${productId}'); COMMIT;`)).map((s: { online_url: string }) => s.online_url.split('/').pop()).sort();
const left = async (productId: string, sid: string) => ((await (await db()).rpc('event_availability', { p_product_id: productId })).data as unknown as { id: string; remaining: number }[])
  .find(s => s.id === sid)!.remaining;
async function seller(sid: string) {
  const info = await actions.getEventAdmin(sid);
  const csv = await actions.exportEventParticipants(sid);
  return { shown: participantRows(info.data!.orders).map(row => row[1]), csv: csv.data!.trim().split('\n').length - 1 };
}

async function bought() {
  const email = `side-${randomUUID()}@example.com`, user = await account(email);
  const made = event(), date = made.session('first'), stripe = fakeStripe();
  const order = seat(user, email, made.product, date);
  stripe.pay(order.pi);
  expect(await seller(date.id)).toEqual({ shown: ['confirmed'], csv: 1 });
  return { email, user, made, date, stripe, order };
}

describe('an event order with a dispute', () => {
  it('open: the seat stays taken, marked in dispute, without the link or a CSV row', async () => {
    const { user, made, date, stripe, order } = await bought();
    await dispute(stripe, order.pi, 'needs_response');
    expect(await seller(date.id)).toEqual({ shown: ['disputed'], csv: 0 });
    expect(links(user, made.product)).toEqual([]);
    expect(await left(made.product, date.id)).toBe(0);
    await dispute(stripe, order.pi, 'won');
    expect(await seller(date.id)).toEqual({ shown: ['confirmed'], csv: 1 });
    expect(links(user, made.product)).toEqual(['first']);
  });

  it('lost: the seat returns to sale', async () => {
    const { made, date, stripe, order } = await bought();
    await dispute(stripe, order.pi, 'needs_response');
    await dispute(stripe, order.pi, 'lost');
    expect(await left(made.product, date.id)).toBe(1);
    expect(await seller(date.id)).toEqual({ shown: ['released'], csv: 0 });
  });

  it('shows only the link of the other, paid date', async () => {
    const { email, user, made, stripe, order } = await bought();
    seat(user, email, made.product, made.session('second'));
    await dispute(stripe, order.pi, 'needs_response');
    expect(links(user, made.product)).toEqual(['second']);
  });

  it('a partial refund keeps the seat, link and list', async () => {
    const { user, made, date, stripe, order } = await bought();
    await fullCardRefund(stripe, order.pi, 2000);
    expect(await seller(date.id)).toEqual({ shown: ['confirmed'], csv: 1 });
    expect(links(user, made.product)).toEqual(['first']);
    expect(await left(made.product, date.id)).toBe(0);
  });
});

const reservation = (orderId: string) => sql(`SELECT status FROM public.seat_reservations WHERE transaction_id='${orderId}';`);

/** The whole amount goes back, then Stripe reports that it did not. */
async function refundThatFails(stripe: ReturnType<typeof fakeStripe>, pi: string) {
  const made = stripe.refund(pi, 10000);
  expect(await deliver('charge.refunded', stripe.charge(pi))).toBe(200);
  return async () => { made.status = 'failed'; expect(await deliver('refund.failed', made)).toBe(200); };
}

describe('a seat released by a refund', () => {
  it('is confirmed again, with its link, when the full refund fails', async () => {
    const { user, made, date, stripe, order } = await bought();
    const fail = await refundThatFails(stripe, order.pi);
    expect(reservation(order.id)).toBe('released');
    await fail();
    expect(reservation(order.id)).toBe('confirmed');
    expect(await left(made.product, date.id)).toBe(0);
    expect(links(user, made.product)).toEqual(['first']);
  });

  it('is confirmed again when the dispute on the order is won after the failed refund', async () => {
    const { user, made, stripe, order } = await bought();
    await dispute(stripe, order.pi, 'needs_response');
    await (await refundThatFails(stripe, order.pi))();
    expect(reservation(order.id)).toBe('released');
    await dispute(stripe, order.pi, 'won');
    expect(reservation(order.id)).toBe('confirmed');
    expect(links(user, made.product)).toEqual(['first']);
  });

  it('sold to someone else meanwhile stays theirs and the order is marked oversold', async () => {
    const { made, date, stripe, order } = await bought();
    const fail = await refundThatFails(stripe, order.pi);
    const email = `side-${randomUUID()}@example.com`;
    const other = seat(await account(email), email, made.product, date);
    await fail();
    expect([reservation(order.id), reservation(other.id)]).toEqual(['released', 'confirmed']);
    expect(sql(`SELECT metadata->>'oversold' FROM public.payment_transactions WHERE id='${order.id}';`)).toBe('true');
  });
});

describe('seats of disputes lost before the upgrade', () => {
  it('are released for sessions not started yet, and only those', async () => {
    const migration = readFileSync(resolve(__dirname, '../../../../supabase/migrations/20261222120000_release_2026_12_6.sql'), 'utf8');
    const backfill = /-- Seats of disputes lost before this release\.\n[^;]*?(UPDATE public\.seat_reservations[^;]+;)/.exec(migration)?.[1] ?? '';
    const lost = async (status: 'lost' | 'open', starts: string) => {
      const made = await bought();
      sql(`UPDATE public.product_sessions SET starts_at='${starts}' WHERE id='${made.date.id}';
        UPDATE public.payment_transactions SET status='disputed' WHERE id='${made.order.id}';
        INSERT INTO public.payment_disputes(stripe_dispute_id,transaction_id,status,previous_payment_status,suspended_at,closed)
          VALUES('dp_${made.order.pi}','${made.order.id}','${status === 'lost' ? 'lost' : 'needs_response'}','completed',now(),${status === 'lost'});`);
      return made.order.id;
    };
    const ids = [await lost('lost', '2099-06-01'), await lost('lost', '2020-06-01'), await lost('open', '2099-06-01')];
    const after = sql(`BEGIN; ${backfill}
      SELECT ${ids.map(id => `(SELECT status FROM public.seat_reservations WHERE transaction_id='${id}')`).join(`||','||`)}; ROLLBACK;`);
    expect(after).toBe('released,confirmed,confirmed');
  });
});
