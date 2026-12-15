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

  const stripeSubscriptionId = subscription.stripe_subscription_id;
  /** Nothing to cancel when Stripe no longer has it or it has already ended; null = still running. */
  const ended = async (): Promise<CancelResult | null> => {
    const current = await stripe.subscriptions.retrieve(stripeSubscriptionId).catch((error: unknown) => {
      if (isMissingInStripe(error)) return null;
      throw error;
    });
    if (!current) {
      console.warn('[subscription-refund-cancel] Stripe has no subscription %s; nothing to cancel after the refund', stripeSubscriptionId);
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
