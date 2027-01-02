/** Resolve Managed Payments and access renewals against the order placed before Checkout opened.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import { isForeignStripeMarker, readStripeInstanceMarker } from '@/lib/stripe/instance-marker';
import type Stripe from 'stripe';
import type { createAdminClient } from '@/lib/supabase/admin';
import type { Database } from '@/types/database';

type AdminClient = ReturnType<typeof createAdminClient>;
type CheckoutOrder = Pick<Database['public']['Tables']['payment_transactions']['Row'],
  'id' | 'sales_mode' | 'product_id' | 'user_id' | 'customer_email' | 'coupon_id'>;

type FulfillmentState = Pick<Database['public']['Tables']['payment_transactions']['Row'],
  'sales_mode' | 'status' | 'fulfillment_pending'>;

/** Completed orders can resume fulfillment. A stalled delivery must not block a refund or dispute indefinitely. */
export function shouldWaitForManagedFulfillment(order: FulfillmentState, chargeCreated: number): boolean {
  return order.sales_mode === 'managed' && order.status === 'completed' && order.fulfillment_pending
    && chargeCreated * 1000 > Date.now() - 24 * 60 * 60 * 1000;
}

/** No local order is normal for legacy direct checkout. Managed checkout and renewals always place one. */
export async function checkoutOrder(
  db: AdminClient, session: Stripe.Checkout.Session, intent?: Stripe.PaymentIntent,
): Promise<CheckoutOrder | null | 'external'> {
  const { data, error } = await db.from('payment_transactions')
    .select('id, sales_mode, product_id, user_id, customer_email, coupon_id')
    .eq('session_id', session.id).maybeSingle();
  if (error) throw new Error('Checkout order lookup failed');
  if (session.metadata?.sellf_renewal === 'true' && !data) throw new Error('Renewal order unavailable');
  if ((session.managed_payments?.enabled || intent?.managed_payments?.enabled) && data?.sales_mode !== 'managed') {
    if (!data && !readStripeInstanceMarker(session) && !readStripeInstanceMarker(intent)) return 'external';
    throw new Error('Checkout order unavailable');
  }
  return data;
}

export function managedBuyer(order: CheckoutOrder | null, session: Stripe.Checkout.Session) {
  if (!order || (order.sales_mode !== 'managed' && session.metadata?.sellf_renewal !== 'true')) return null;
  const email = order.user_id ? order.customer_email : session.customer_details?.email;
  if (!email || !order.product_id) throw new Error('Managed checkout details unavailable');
  return { email, userId: order.user_id, productId: order.product_id, couponId: order.coupon_id };
}

type IntentCheckout = { kind: 'foreign' | 'pending' | 'other' } | { kind: 'managed' | 'renewal'; session: Stripe.Checkout.Session };

/** A marker-only or renewal intent can precede both the session lookup and the paid session state. */
export async function resolveIntentCheckout(
  stripe: Stripe, db: AdminClient, intent: Stripe.PaymentIntent,
): Promise<IntentCheckout> {
  const marker = readStripeInstanceMarker(intent);
  if (await isForeignStripeMarker(marker)) return { kind: 'foreign' };
  const { data: [session] } = await stripe.checkout.sessions.list({ payment_intent: intent.id, limit: 1 });
  if (!session) {
    if (marker) return { kind: 'pending' };
    const { data, error } = await db.from('payment_transactions').select('sales_mode')
      .eq('stripe_payment_intent_id', intent.id).maybeSingle();
    if (error) throw new Error('Payment order lookup failed');
    if (data?.sales_mode === 'managed') return { kind: 'pending' };
    return { kind: intent.managed_payments?.enabled ? 'foreign' : 'other' };
  }
  if (await isForeignStripeMarker(readStripeInstanceMarker(session))) return { kind: 'foreign' };
  if (session.mode !== 'payment' || !session.id.startsWith('cs_')) return { kind: 'other' };
  const checkout = await checkoutOrder(db, session, intent);
  if (checkout === 'external') return { kind: 'foreign' };
  const renewal = session.metadata?.sellf_renewal === 'true';
  if (!renewal && checkout?.sales_mode !== 'managed') return { kind: 'other' };
  const pi = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (pi !== intent.id || session.status !== 'complete' || session.payment_status !== 'paid') return { kind: 'pending' };
  return { kind: renewal ? 'renewal' : 'managed', session };
}
