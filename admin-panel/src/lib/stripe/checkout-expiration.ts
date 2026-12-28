/**
 * Close unpaid checkout sessions and reconcile their pending transactions.
 * @see src/app/api/create-payment-intent/route.ts
 * @see src/app/api/webhooks/stripe/route.ts
 */
import { verifyCheckoutBinding } from '@/lib/security/checkout-binding';
import { isForeignStripeMarker, readStripeInstanceMarker } from '@/lib/stripe/instance-marker';
import type Stripe from 'stripe';
import type { createAdminClient } from '@/lib/supabase/admin';

type ExpirationResult =
  | { success: true; outcome: 'closed' | 'pending' | 'paid' | 'foreign'; error?: never }
  | { success: false; error: string; status: number };

export async function abandonPendingCheckoutSession(
  supabase: ReturnType<typeof createAdminClient>,
  sessionId: string,
): Promise<ExpirationResult> {
  try {
    const { error } = await supabase
      .from('payment_transactions')
      .update({ status: 'abandoned', updated_at: new Date().toISOString() })
      .eq('session_id', sessionId)
      .eq('status', 'pending');
    if (!error) {
      const cleanup = await supabase.from('subscription_checkout_fields').delete().eq('stripe_object_id', sessionId);
      return cleanup.error ? { success: false, error: 'Unable to reconcile checkout session', status: 503 } : { success: true, outcome: 'closed' };
    }
    console.error('[abandonPendingCheckoutSession] Update failed:', error);
  } catch (error) {
    console.error('[abandonPendingCheckoutSession] Request failed:', error instanceof Error ? error.message : 'Unknown error');
  }
  return { success: false, error: 'Unable to reconcile checkout session', status: 503 };
}

async function paymentOutcome(stripe: Stripe, session: Stripe.Checkout.Session): Promise<ExpirationResult | null> {
  const intent = typeof session.payment_intent === 'string'
    ? await stripe.paymentIntents.retrieve(session.payment_intent) : session.payment_intent;
  if (session.payment_status === 'paid' || intent?.status === 'succeeded'
    || (session.status === 'complete' && session.payment_status === 'no_payment_required')) {
    return { success: true, outcome: 'paid' };
  }
  // A completed session can still have an outstanding bank debit or authorization.
  const failed = session.payment_status === 'unpaid' && (intent?.status === 'requires_payment_method' || intent?.status === 'canceled');
  if (intent?.status === 'processing' || intent?.status === 'requires_capture'
    || (session.status === 'complete' && !failed) || !session.status) {
    return { success: true, outcome: 'pending' };
  }
  return null;
}

export async function expireBoundCheckoutSession(
  stripe: Stripe,
  supabase: ReturnType<typeof createAdminClient>,
  input: { clientSecret: unknown; bindingToken: unknown },
): Promise<ExpirationResult> {
  const sessionId = typeof input.clientSecret === 'string' ? input.clientSecret.split('_secret_')[0] : '';
  if (!/^cs_(test|live)_[a-zA-Z0-9]+$/.test(sessionId)) {
    return { success: false, error: 'Invalid checkout session format', status: 400 };
  }
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] });
    const productId = session.metadata?.product_id;
    if (!productId || typeof input.bindingToken !== 'string' || !verifyCheckoutBinding(input.bindingToken, {
      stripeObjectId: sessionId,
      userId: session.metadata?.user_id || null,
      productId,
    })) {
      return { success: false, error: 'Invalid checkout binding', status: 403 };
    }
    // Another installation's session (shared Stripe account, restored copy): never touched here.
    if (await isForeignStripeMarker(readStripeInstanceMarker(session))) return { success: true, outcome: 'foreign' };
    const payment = await paymentOutcome(stripe, session);
    if (payment) return payment;
    // Expiring an open session also cancels an unfinished 3DS challenge.
    if (session.status === 'open') {
      try {
        await stripe.checkout.sessions.expire(sessionId);
      } catch (error) {
        // Stripe refuses expiration if confirmation finished after the first read.
        if ((error as Stripe.errors.StripeError)?.statusCode !== 400) throw error;
        const latest = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] });
        const outcome = await paymentOutcome(stripe, latest);
        if (outcome) return outcome;
        if (latest.status === 'open') throw error;
      }
    }
    return await abandonPendingCheckoutSession(supabase, sessionId);
  } catch (error) {
    console.error('[expireBoundCheckoutSession] Expiration failed:', error instanceof Error ? error.message : 'Unknown error');
    return { success: false, error: 'Unable to expire checkout session', status: 503 };
  }
}
