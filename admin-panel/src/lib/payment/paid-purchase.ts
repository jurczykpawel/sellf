/** Money of a paid order for the browser purchase event of the payment status page, equal to the server event.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import 'server-only';
import { fromMinorUnits } from '@/lib/currency/minor-units';
import type { createAdminClient } from '@/lib/supabase/admin';

export interface PaidPurchase {
  value: number;
  currency: string;
  /** Session of the stored order: the reference the server event ID is built from. */
  eventRef?: string;
}

/**
 * The stored order, or before it is stored (subscriptions) the amount Stripe reported.
 * Undefined when neither can be read: no amount is made up.
 */
export async function paidPurchase(
  db: ReturnType<typeof createAdminClient>, order: { sessionId?: string; paymentIntentId?: string },
  stripe: { amount_total?: number; amount?: number; currency?: string },
): Promise<PaidPurchase | undefined> {
  const query = db.from('payment_transactions').select('session_id, amount, currency');
  const { data, error } = await (order.sessionId
    ? query.eq('session_id', order.sessionId)
    : query.eq('stripe_payment_intent_id', order.paymentIntentId ?? '')).maybeSingle();
  if (error) console.error('[paid-purchase] Order lookup failed:', error.message);
  const amount = data ? data.amount : stripe.amount_total ?? stripe.amount;
  const currency = (data ?? stripe).currency?.toUpperCase();
  if (amount === undefined || !currency) return undefined;
  return { value: fromMinorUnits(amount, currency), currency, eventRef: data?.session_id ?? undefined };
}
