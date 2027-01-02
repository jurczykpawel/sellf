/**
 * Holds of one payment session on a limited coupon and on limited sale units. Opening a checkout
 * only checks (`store: false`); "Pay" (and the embed, when it opens) holds until the session ends.
 * @see supabase/migrations/20261222120000_release_2026_12_6.sql (hold_checkout_session)
 */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { Database } from '@/types/database';
import { SALE_UNITS_CODE } from '@/lib/checkout/sale-units';

export { SALE_UNITS_CODE };

/** How long a session stays payable when it uses a limited code or a limited sale. */
export const LIMITED_SESSION_SECONDS = 3600;

const resultSchema = z.union([
  z.object({ ok: z.literal(true), limited: z.boolean() }),
  z.object({ ok: z.literal(false), reason: z.enum(['sale', 'coupon', 'closed']), left: z.number().int().optional() }),
]);

export async function holdCheckout(db: SupabaseClient<Database>, input: {
  sessionId: string | null; productId: string; couponId: string | null; quantity: number; unitPrice: number;
  currency: string; email: string | null; source: string | null; expiresAt: number | null;
  /** false: only check, with the holds of `sessionId` not counted against the buyer. */
  store?: boolean;
}) {
  const { data, error } = await db.rpc('hold_checkout_session', {
    p_session_id: input.sessionId as string, p_product_id: input.productId, p_coupon_id: input.couponId as string,
    p_quantity: input.quantity, p_unit_price: input.unitPrice, p_currency: input.currency, p_email: input.email as string,
    p_source: input.source as string, p_expires_at: (input.expiresAt ? new Date(input.expiresAt * 1000).toISOString() : null) as string,
    p_store: input.store ?? true,
  });
  if (error) throw new Error(`Checkout hold unavailable: ${error.message}`);
  const result = resultSchema.parse(data);
  // A limited coupon alone also sets limited. A sold-out sale no longer returns a unit count.
  if (!result.ok || (result.limited && !input.couponId)) return result;
  const { data: product, error: readError } = await db.from('products')
    .select('sale_price, sale_quantity_limit, sale_quantity_sold, event_mode').eq('id', input.productId).single();
  if (readError) throw new Error(`Checkout hold unavailable: ${readError.message}`);
  if (!product.event_mode && product.sale_price === input.unitPrice && product.sale_quantity_limit != null
    && (product.sale_quantity_sold ?? 0) + input.quantity > product.sale_quantity_limit) {
    return { ok: false, reason: 'sale', left: 0 } as const;
  }
  return result;
}

/**
 * A buyer who opens the embed again takes their own hold with them: the same address, network and
 * product. The previous session is expired first; one Stripe will not expire (paid or being paid)
 * keeps its hold.
 */
export async function takeOverHolds(stripe: Stripe, db: SupabaseClient<Database>,
  input: { productId: string; email: string; source: string }) {
  const { data, error } = await db.from('coupon_reservations').select('session_id')
    .eq('product_id', input.productId).eq('customer_email', input.email.trim().toLowerCase()).eq('source', input.source)
    .not('session_id', 'is', null).gt('expires_at', new Date().toISOString());
  if (error) throw new Error(`Checkout hold unavailable: ${error.message}`);
  for (const { session_id: id } of data) {
    try {
      const session = await stripe.checkout.sessions.retrieve(id!);
      if (session.status === 'open') await stripe.checkout.sessions.expire(id!);
      else if (session.status !== 'expired') continue;
    } catch (error) {
      console.error('[takeOverHolds] Session kept:', error instanceof Error ? error.message : 'Unknown error');
      continue;
    }
    await db.from('coupon_reservations').delete().eq('session_id', id!);
  }
}

/** The body of the 409 answered when the sale price has too few units left. */
export const saleUnitsRefusal = (left: number) => ({ error: 'Not enough units left at the sale price', code: SALE_UNITS_CODE, left });
