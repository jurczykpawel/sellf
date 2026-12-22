import Stripe from 'stripe';
import { WebhookService } from '@/lib/services/webhook-service';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { SubProductSummary } from '@/lib/services/subscription-webhook-payload';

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

/** Stripe answers 404 resource_missing for a subscription it does not have (deleted, e.g. with its test clock). */
function isMissingInStripe(error: unknown): boolean {
  return error instanceof Stripe.errors.StripeInvalidRequestError && error.statusCode === 404 && error.code === 'resource_missing';
}

/**
 * Stripe never sends customer.subscription.deleted for a subscription it no longer has, so the local end
 * (the full refund ended the row) is announced here: subscription.canceled with reason not_in_stripe,
 * the canceled payload's shape. One delivery per subscription (delivery key), whoever calls first.
 */
async function announceEndedOutsideStripe(supabase: unknown, transactionId: string, subscriptionRowId: string): Promise<void> {
  const db = supabase as SupabaseClient<Database>;
  try {
    const { data: row } = await db.from('subscriptions')
      .select('user_id, product_id, status, cancel_at_period_end, canceled_at, stripe_subscription_id, product_summary')
      .eq('id', subscriptionRowId).maybeSingle();
    if (!row || row.status !== 'canceled' || !row.product_id || !row.canceled_at) return;
    const [{ data: order }, { data: product }] = await Promise.all([
      db.from('payment_transactions').select('customer_email').eq('id', transactionId).maybeSingle(),
      db.from('products').select('id, name, slug, currency, recurring_price, billing_interval, billing_interval_count').eq('id', row.product_id).maybeSingle(),
    ]);
    const summary = (row.product_summary as SubProductSummary | null) ?? product;
    if (!order?.customer_email || !summary) return;
    const endedAt = new Date(row.canceled_at).toISOString();
    await WebhookService.trigger('subscription.canceled', {
      customer: { email: order.customer_email, userId: row.user_id },
      product: summary,
      subscription: {
        stripeSubscriptionId: row.stripe_subscription_id, status: 'canceled', canceledAt: endedAt,
        cancelAtPeriodEnd: row.cancel_at_period_end, endedAt, endsAt: endedAt, reason: 'not_in_stripe',
      },
    }, db, row.product_id, `${row.stripe_subscription_id}:not_in_stripe`);
  } catch (error) {
    console.error('[subscription-refund-cancel] subscription.canceled for %s not sent:', subscriptionRowId, error);
  }
}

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
  /** Nothing to cancel when Stripe no longer has it or it has already ended; null = still running. */
  const ended = async (): Promise<CancelResult | null> => {
    const current = await stripe.subscriptions.retrieve(stripeSubscriptionId).catch((error: unknown) => {
      if (isMissingInStripe(error)) return null;
      throw error;
    });
    if (!current) {
      console.warn('[subscription-refund-cancel] Stripe has no subscription %s; nothing to cancel after the refund', stripeSubscriptionId);
      await announceEndedOutsideStripe(supabase, transaction.id, transaction.subscription_id!);
      return { ok: true, canceled: false, reason: 'not_in_stripe' };
    }
    return current.status === 'canceled' ? { ok: true, canceled: false, reason: 'already_ended' } : null;
  };

  try {
    const before = await ended();
    if (before) return before;
    try {
      await stripe.subscriptions.cancel(stripeSubscriptionId);
    } catch (error) {
      // The refund and its charge.refunded webhook both read it running: Stripe answers the later
      // cancel with "No such subscription" once the earlier one has ended it.
      const after = isMissingInStripe(error) ? await ended() : null;
      if (after) return after;
      throw error;
    }
    return { ok: true, canceled: true, stripeSubscriptionId };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown Stripe error';
    return { ok: false, reason: `Failed to schedule subscription cancellation: ${message}` };
  }
}
