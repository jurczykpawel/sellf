/** Resolve one-time Managed Payments against the order placed before Checkout opened.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import { isForeignStripeMarker, readStripeInstanceMarker } from '@/lib/stripe/instance-marker';
import type Stripe from 'stripe';
import type { createAdminClient } from '@/lib/supabase/admin';

type AdminClient = ReturnType<typeof createAdminClient>;

export async function checkoutOrder(db: AdminClient, session: Stripe.Checkout.Session) {
  const { data, error } = await db.from('payment_transactions')
    .select('id, sales_mode, product_id, user_id, customer_email, coupon_id')
    .eq('session_id', session.id).maybeSingle();
  if (error || (session.managed_payments?.enabled && data?.sales_mode !== 'managed')) {
    throw new Error('Checkout order unavailable');
  }
  return data;
}

export function managedBuyer(order: Awaited<ReturnType<typeof checkoutOrder>>, session: Stripe.Checkout.Session) {
  if (order?.sales_mode !== 'managed') return null;
  const email = order.user_id ? order.customer_email : session.customer_details?.email;
  if (!email || !order.product_id) throw new Error('Managed checkout details unavailable');
  return { email, userId: order.user_id, productId: order.product_id, couponId: order.coupon_id };
}

type IntentCheckout = { kind: 'foreign' | 'pending' | 'other' } | { kind: 'managed'; session: Stripe.Checkout.Session };

/** A marker-only intent can precede both the session lookup and the paid session state. */
export async function resolveIntentCheckout(
  stripe: Stripe, db: AdminClient, intent: Stripe.PaymentIntent,
): Promise<IntentCheckout> {
  const marker = readStripeInstanceMarker(intent);
  if (await isForeignStripeMarker(marker)) return { kind: 'foreign' };
  const { data: [session] } = await stripe.checkout.sessions.list({ payment_intent: intent.id, limit: 1 });
  if (!session) return { kind: marker ? 'pending' : 'other' };
  if (await isForeignStripeMarker(readStripeInstanceMarker(session))) return { kind: 'foreign' };
  if (session.mode !== 'payment' || !session.id.startsWith('cs_')) return { kind: 'other' };
  const order = await checkoutOrder(db, session);
  if (order?.sales_mode !== 'managed') return { kind: 'other' };
  const pi = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (pi !== intent.id || session.status !== 'complete' || session.payment_status !== 'paid') return { kind: 'pending' };
  return { kind: 'managed', session };
}
