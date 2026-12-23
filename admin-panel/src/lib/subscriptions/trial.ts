/** One trial per product and buyer. Both checkouts and the payment step decide it here. */
import { getTrialDays } from '@/lib/checkout/trial-display';
import { normalizePurchaseEmail } from '@/lib/checkout/normalize-email';
import { createPlatformClient } from '@/lib/supabase/admin';

export interface TrialBuyer {
  userId?: string | null;
  email?: string | null;
  stripeCustomerId?: string | null;
}

/** The trial length this buyer gets for the product, or null when the first payment is due now. */
export async function eligibleTrialDays(product: Parameters<typeof getTrialDays>[0] & { id: string }, buyer: TrialBuyer): Promise<number | null> {
  const days = getTrialDays(product);
  if (!days) return null;
  const db = createPlatformClient();
  const users = new Set(buyer.userId ? [buyer.userId] : []);
  if (buyer.email) {
    const { data, error } = await db.rpc('find_user_id_by_email', { p_email: normalizePurchaseEmail(buyer.email) });
    if (error) throw new Error('Trial history unavailable', { cause: error });
    if (typeof data === 'string' && data) users.add(data);
  }
  const owners = [
    ...(users.size ? [`user_id.in.(${[...users].join(',')})`] : []),
    ...(buyer.stripeCustomerId && /^cus_\w+$/.test(buyer.stripeCustomerId) ? [`stripe_customer_id.eq.${buyer.stripeCustomerId}`] : []),
  ];
  if (!owners.length) return days;
  // A subscription left unpaid at checkout never started its trial.
  const { data, error } = await db.from('subscriptions').select('id').eq('product_id', product.id)
    .not('trial_end', 'is', null).not('status', 'in', '(incomplete,incomplete_expired)').or(owners.join(',')).limit(1);
  if (error) throw new Error('Trial history unavailable', { cause: error });
  return data.length ? null : days;
}
