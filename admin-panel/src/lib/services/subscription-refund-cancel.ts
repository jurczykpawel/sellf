import type Stripe from 'stripe';
import { announceEndedOutsideStripe, endInStripe } from '@/lib/services/subscription-end';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

interface CancelInput {
  supabase: unknown;
  stripe: Stripe;
  transaction: {
    id: string;
    subscription_id?: string | null;
  };
}

interface SubscriptionQueryClient {
  from: (table: 'subscriptions') => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => PromiseLike<{
          data: { stripe_subscription_id: string | null; cancel_at_period_end: boolean | null; status: string } | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
}

type CancelResult =
  | { ok: true; canceled: false; reason: 'not_subscription_payment' | 'missing_subscription_row' | 'already_ended' | 'not_in_stripe' }
  | { ok: true; canceled: true; stripeSubscriptionId: string }
  | { ok: false; reason: string };

export async function scheduleSubscriptionCancelAfterFullRefund({
  supabase,
  stripe,
  transaction,
}: CancelInput): Promise<CancelResult> {
  if (!transaction.subscription_id) {
    return { ok: true, canceled: false, reason: 'not_subscription_payment' };
  }

  const subscriptionClient = supabase as SubscriptionQueryClient;
  const { data: subscription, error } = await subscriptionClient
    .from('subscriptions')
    .select('stripe_subscription_id, cancel_at_period_end, status')
    .eq('id', transaction.subscription_id)
    .maybeSingle();

  if (error) {
    return { ok: false, reason: `Failed to load subscription row: ${error.message}` };
  }

  if (!subscription?.stripe_subscription_id) {
    return { ok: true, canceled: false, reason: 'missing_subscription_row' };
  }

  const stripeSubscriptionId = subscription.stripe_subscription_id;
  try {
    const outcome = await endInStripe(stripe, stripeSubscriptionId);
    if (outcome === 'canceled') return { ok: true, canceled: true, stripeSubscriptionId };
    if (outcome === 'not_in_stripe') {
      console.warn('[subscription-refund-cancel] Stripe has no subscription %s; nothing to cancel after the refund', stripeSubscriptionId);
      const db = supabase as SupabaseClient<Database>;
      const { data: order } = await db.from('payment_transactions').select('customer_email').eq('id', transaction.id).maybeSingle();
      await announceEndedOutsideStripe(db, transaction.subscription_id!, order?.customer_email);
    }
    return { ok: true, canceled: false, reason: outcome };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown Stripe error';
    return { ok: false, reason: `Failed to schedule subscription cancellation: ${message}` };
  }
}
