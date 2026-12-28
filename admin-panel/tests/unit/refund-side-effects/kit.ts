/** Fixtures shared by the tests of what a refund or dispute does besides the buyer's own access. */
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { deliver, fakeStripe, product, serviceRole, sql } from '../refund-state/shop';

type Stripe = ReturnType<typeof fakeStripe>;

/** A bundle and its component; `first` says which of the two has the lower id. */
export function bundle(first: 'bundle' | 'component'): { main: string; component: string } {
  const [low, high] = [product('Side component'), product('Side bundle')].sort();
  const [main, component] = first === 'bundle' ? [low!, high!] : [high!, low!];
  sql(`UPDATE public.products SET is_bundle=true WHERE id='${main}';
    INSERT INTO public.bundle_items(bundle_product_id,component_product_id) VALUES('${main}','${component}');`);
  return { main, component };
}

/** When the account's access ends: a timestamp, 'open', or 'none'. */
export function accessEnd(user: string, productId: string): string {
  return sql(`SELECT coalesce((SELECT coalesce(to_char(access_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD'),'open')
    FROM public.user_product_access WHERE user_id='${user}' AND product_id='${productId}'),'none');`);
}

export function grantByHand(user: string, productId: string, until: string): void {
  sql(`INSERT INTO public.user_product_access(user_id,product_id,access_expires_at,grant_source,independent_access)
    VALUES('${user}','${productId}','${until}','manual',public.access_independent_grant('add',now(),'${until}',1));`);
}

/** A paid card order of `main` with one order bump and named participants, granted by the real completion step. */
export function groupOrder(buyer: string, email: string, main: string, bump: string, participants: string[]): { id: string; pi: string } {
  const id = randomUUID(), pi = `pi_${id.replaceAll('-', '')}`;
  const people = JSON.stringify({ participants: { people: participants.map(address => ({ email: address })) } });
  sql(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,order_details,pricing_snapshot_version,paid_at)
      VALUES('${id}','${main}','${buyer}','${email}','${pi}','${pi}',10000,'PLN','completed','${people}',1,now());
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
      VALUES('${id}','${main}','main_product',1,80,80,'PLN','Side main'),('${id}','${bump}','order_bump',1,20,20,'PLN','Side bump');
    BEGIN; ${serviceRole.replace('SET ', 'SET LOCAL ')}
    SELECT public._order_grant_and_record('${id}','${buyer}',NULL,'${buyer}',NULL,'none'); COMMIT;`);
  return { id, pi };
}

export async function fullCardRefund(stripe: Stripe, pi: string, amount = 10000): Promise<void> {
  stripe.pay(pi);
  stripe.refund(pi, amount);
  const status = await deliver('charge.refunded', stripe.charge(pi));
  if (status !== 200) throw new Error(`charge.refunded answered ${status}`);
}

export async function transferRefund(orderId: string): Promise<number> {
  const { POST } = await import('@/app/api/v1/payments/[id]/refund/route');
  const response = await POST(new NextRequest(`http://localhost/api/v1/payments/${orderId}/refund`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bank_transfer_sent: true }),
  }), { params: Promise.resolve({ id: orderId }) });
  return response.status;
}

/** A dispute event through the real webhook. */
export async function dispute(stripe: Stripe, pi: string, status: 'needs_response' | 'won' | 'lost'): Promise<void> {
  const object = { id: `dp_${pi}`, object: 'dispute', charge: `ch_${pi}`, payment_intent: pi, status, amount: 10000, currency: 'pln',
    reason: 'fraudulent', created: Math.floor(Date.now() / 1000) - 5 };
  stripe.state.disputes.set(object.id, object);
  const answer = await deliver(status === 'needs_response' ? 'charge.dispute.created' : 'charge.dispute.closed', object);
  if (answer !== 200) throw new Error(`dispute ${status} answered ${answer}`);
}
