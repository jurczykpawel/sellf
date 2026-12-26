/**
 * Ending a Stripe subscription from the panel or after a full refund.
 * @see src/lib/services/subscription-refund-cancel.ts, src/app/api/users/[id]/access/route.ts
 */
import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { WebhookService } from '@/lib/services/webhook-service';
import type { SubProductSummary } from '@/lib/services/subscription-webhook-payload';

/** Statuses in which Stripe will charge again unless an end is scheduled. */
const CHARGING_STATUSES = ['trialing', 'active', 'past_due', 'unpaid', 'paused'];

/** The subscriptions that will keep charging this person for any of these products. */
export function chargingSubscriptions(db: SupabaseClient<Database>, userId: string, productIds: string[]) {
  return db.from('subscriptions').select('id, product_id, stripe_subscription_id')
    .eq('user_id', userId).in('product_id', productIds).in('status', CHARGING_STATUSES).eq('cancel_at_period_end', false);
}

/** Stripe answers 404 resource_missing for a subscription it does not have (deleted, e.g. with its test clock). */
function isMissingInStripe(error: unknown): boolean {
  return error instanceof Stripe.errors.StripeInvalidRequestError && error.statusCode === 404 && error.code === 'resource_missing';
}

/** Cancels at once, without refund or proration; one Stripe no longer has or has already ended counts as ended. */
export async function endInStripe(stripe: Stripe, id: string): Promise<'canceled' | 'already_ended' | 'not_in_stripe'> {
  /** null = still running. */
  const ended = async () => {
    const current = await stripe.subscriptions.retrieve(id).catch((error: unknown) => {
      if (isMissingInStripe(error)) return null;
      throw error;
    });
    if (!current) return 'not_in_stripe' as const;
    return current.status === 'canceled' ? 'already_ended' as const : null;
  };
  const before = await ended();
  if (before) return before;
  try {
    await stripe.subscriptions.cancel(id);
  } catch (error) {
    // Two callers both read it running: Stripe answers the later cancel with "No such subscription".
    const after = isMissingInStripe(error) ? await ended() : null;
    if (after) return after;
    throw error;
  }
  return 'canceled';
}

/**
 * Stripe never sends customer.subscription.deleted for a subscription it no longer has, so the local end
 * is announced here: subscription.canceled with reason not_in_stripe, the canceled payload's shape.
 * One delivery per subscription (delivery key), whoever calls first.
 */
export async function announceEndedOutsideStripe(db: SupabaseClient<Database>, subscriptionRowId: string, email: string | null | undefined): Promise<void> {
  try {
    const { data: row } = await db.from('subscriptions')
      .select('user_id, product_id, status, cancel_at_period_end, canceled_at, stripe_subscription_id, product_summary')
      .eq('id', subscriptionRowId).maybeSingle();
    if (!email || !row || row.status !== 'canceled' || !row.product_id || !row.canceled_at) return;
    const { data: product } = await db.from('products')
      .select('id, name, slug, currency, recurring_price, billing_interval, billing_interval_count').eq('id', row.product_id).maybeSingle();
    const summary = (row.product_summary as SubProductSummary | null) ?? product;
    if (!summary) return;
    const endedAt = new Date(row.canceled_at).toISOString();
    await WebhookService.trigger('subscription.canceled', {
      customer: { email, userId: row.user_id },
      product: summary,
      subscription: {
        stripeSubscriptionId: row.stripe_subscription_id, status: 'canceled', canceledAt: endedAt,
        cancelAtPeriodEnd: row.cancel_at_period_end, endedAt, endsAt: endedAt, reason: 'not_in_stripe',
      },
    }, db, row.product_id, `${row.stripe_subscription_id}:not_in_stripe`);
  } catch (error) {
    console.error('[subscription-end] subscription.canceled for %s not sent:', subscriptionRowId, error);
  }
}
