import Stripe from 'stripe';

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

  try {
    const current = await stripe.subscriptions.retrieve(subscription.stripe_subscription_id).catch((error: unknown) => {
      if (isMissingInStripe(error)) return null;
      throw error;
    });
    if (!current) {
      console.warn('[subscription-refund-cancel] Stripe has no subscription %s; nothing to cancel after the refund', subscription.stripe_subscription_id);
      return { ok: true, canceled: false, reason: 'not_in_stripe' };
    }
    if (current.status === 'canceled') return { ok: true, canceled: false, reason: 'already_ended' };
    await stripe.subscriptions.cancel(subscription.stripe_subscription_id);
    return { ok: true, canceled: true, stripeSubscriptionId: subscription.stripe_subscription_id };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown Stripe error';
    return { ok: false, reason: `Failed to schedule subscription cancellation: ${message}` };
  }
}
