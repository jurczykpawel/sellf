/** Money of an order charged in the buyer currency, for the purchase event of the payment status page.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import 'server-only';
import { fromMinorUnits } from '@/lib/currency/minor-units';
import type { createAdminClient } from '@/lib/supabase/admin';

export interface ConvertedPurchase {
  value: number;
  currency: string;
  /** Catalog price of the main product as the buyer saw it. */
  price: number;
}

/** Undefined for an order in the product currency, which reports the product price. */
export async function convertedPurchase(
  db: ReturnType<typeof createAdminClient>, order: { sessionId?: string; paymentIntentId?: string },
): Promise<ConvertedPurchase | undefined> {
  const query = db.from('payment_transactions').select('amount, currency, payment_line_items(unit_price, item_type)')
    .not('fx_rate', 'is', null).eq('payment_line_items.item_type', 'main_product');
  const { data, error } = await (order.sessionId
    ? query.eq('session_id', order.sessionId)
    : query.eq('stripe_payment_intent_id', order.paymentIntentId ?? '')).maybeSingle();
  if (error) console.error('[converted-purchase] Order lookup failed:', error.message);
  if (!data) return undefined;
  const value = fromMinorUnits(data.amount, data.currency);
  return { value, currency: data.currency, price: data.payment_line_items[0]?.unit_price ?? value };
}
