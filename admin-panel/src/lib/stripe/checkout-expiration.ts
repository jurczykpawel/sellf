/**
 * Close unpaid checkout sessions and reconcile their pending transactions.
 * @see src/app/api/create-payment-intent/route.ts
 * @see src/app/api/webhooks/stripe/route.ts
 */
import { CHECKOUT_PAYMENT_ACTION, CHECKOUT_PAYMENT_PAID, CHECKOUT_PAYMENT_PENDING } from '@/lib/checkout/request-error';
import { PENDING_GUEST_EMAIL } from '@/lib/orders/guest-email';
import { boundCheckoutSessionId, signCheckoutBinding, verifyCheckoutBinding } from '@/lib/security/checkout-binding';
import { endInStripe } from '@/lib/services/subscription-end';
import { isForeignStripeMarker, readStripeInstanceMarker } from '@/lib/stripe/instance-marker';
import { getStripeServer } from '@/lib/stripe/server';
import type { User } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { createAdminClient } from '@/lib/supabase/admin';

type ExpirationResult =
  | { success: true; outcome: 'closed' | 'action' | 'pending' | 'paid' | 'foreign'; error?: never }
  | { success: false; error: string; status: number };

export function checkoutExpirationProblem(result: ExpirationResult): { status: number; error: string; code?: string } | null {
  if (!result.success) return { status: result.status, error: result.error };
  if (result.outcome === 'closed' || result.outcome === 'foreign') return null;
  const code = { action: CHECKOUT_PAYMENT_ACTION, paid: CHECKOUT_PAYMENT_PAID, pending: CHECKOUT_PAYMENT_PENDING }[result.outcome];
  return { status: 409, code, error: 'Check the previous payment' };
}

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

async function intentStatus(stripe: Stripe, reference?: string | Stripe.PaymentIntent | null) {
  return typeof reference === 'string' ? (await stripe.paymentIntents.retrieve(reference)).status : reference?.status;
}

async function invoicePaymentStatus(stripe: Stripe, invoice: string) {
  const payments = await stripe.invoicePayments.list({ invoice, expand: ['data.payment.payment_intent'] });
  if (payments.data.some(item => item.status === 'paid')) return 'succeeded';
  const open = payments.data.filter(item => item.status === 'open');
  // An incomplete list or several outstanding attempts cannot establish failure.
  if (payments.has_more || open.length > 1) return;
  if (open.length) return intentStatus(stripe, open[0].payment.payment_intent);
  if (payments.data.length && payments.data.every(item => item.status === 'canceled')) return 'canceled';
}

/** Stripe can void the first invoice itself. Otherwise cancellation stops only automatic collection. */
async function closeFirstInvoice(stripe: Stripe, id: string) {
  const invoice = await stripe.invoices.retrieve(id);
  if (invoice.billing_reason !== 'subscription_create') return 'canceled';
  if (invoice.status === 'paid') return 'succeeded';
  if (invoice.status === 'open') await stripe.invoices.voidInvoice(id);
  return 'canceled';
}

async function subscriptionPaymentStatus(stripe: Stripe, session: Stripe.Checkout.Session) {
  const sub = typeof session.subscription === 'string' ? await stripe.subscriptions.retrieve(session.subscription) : session.subscription;
  if (sub?.status === 'incomplete_expired') return 'canceled';
  if (!sub?.latest_invoice) return sub?.status === 'canceled' ? 'canceled' : undefined;
  const id = typeof sub.latest_invoice === 'string' ? sub.latest_invoice : sub.latest_invoice.id;
  // An earlier check may have ended the subscription without voiding its invoice.
  if (sub.status === 'canceled') return closeFirstInvoice(stripe, id);
  const status = await invoicePaymentStatus(stripe, id);
  if (status !== 'requires_payment_method' && status !== 'canceled') return status;

  // A retry can settle the first invoice while the buyer returns to checkout.
  const latest = await stripe.checkout.sessions.retrieve(session.id);
  if (latest.payment_status === 'paid' || latest.payment_status === 'no_payment_required') return 'succeeded';
  const invoice = await stripe.invoices.retrieve(id);
  if (invoice.status === 'paid') return 'succeeded';
  if (invoice.billing_reason !== 'subscription_create') return;
  const current = await invoicePaymentStatus(stripe, id);
  if (current !== 'requires_payment_method' && current !== 'canceled') return current;
  await endInStripe(stripe, sub.id);
  return closeFirstInvoice(stripe, id);
}

async function paymentOutcome(stripe: Stripe, session: Stripe.Checkout.Session, cancelAction: boolean): Promise<ExpirationResult | null> {
  const status = session.mode === 'subscription' && session.status === 'complete' && session.payment_status === 'unpaid'
    ? await subscriptionPaymentStatus(stripe, session) : await intentStatus(stripe, session.payment_intent);
  if (session.payment_status === 'paid' || status === 'succeeded'
    || (session.status === 'complete' && session.payment_status === 'no_payment_required')) {
    return { success: true, outcome: 'paid' };
  }
  if (session.status === 'open' && status === 'requires_action' && !cancelAction) {
    return { success: true, outcome: 'action' };
  }
  // A completed session can still have an outstanding bank debit or authorization.
  const failed = session.payment_status === 'unpaid' && (status === 'requires_payment_method' || status === 'canceled');
  if (status === 'processing' || status === 'requires_capture'
    || (session.status === 'complete' && !failed) || !session.status) {
    return { success: true, outcome: 'pending' };
  }
  return null;
}

export async function expireBoundCheckoutSession(
  stripe: Stripe,
  supabase: ReturnType<typeof createAdminClient>,
  input: { clientSecret: unknown; bindingToken: unknown },
  cancelAction = false,
  /** The buyer's verified session: Stripe may no longer know it, while its pending order still holds the slot. */
  ownSessionId?: string | null,
): Promise<ExpirationResult> {
  const sessionId = typeof input.clientSecret === 'string' ? input.clientSecret.split('_secret_')[0] : '';
  if (!/^cs_(test|live)_[a-zA-Z0-9]+$/.test(sessionId)) {
    return { success: false, error: 'Invalid checkout session format', status: 400 };
  }
  const missing = async (): Promise<ExpirationResult> => ownSessionId === sessionId
    ? abandonPendingCheckoutSession(supabase, sessionId) : { success: true, outcome: 'closed' };
  try {
    const retrieve = () => stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] })
      .catch((error: Stripe.errors.StripeError) => {
        if (error.code === 'resource_missing') return null;
        throw error;
      });
    const session = await retrieve();
    if (!session) return await missing();
    const productId = session.metadata?.product_id;
    if (!productId || typeof input.bindingToken !== 'string' || !verifyCheckoutBinding(input.bindingToken, {
      stripeObjectId: sessionId,
      userId: session.metadata?.user_id || null,
      renewal: input.bindingToken.startsWith('r.') ? input.bindingToken.split('.')[1] : undefined,
      productId,
    })) {
      return { success: false, error: 'Invalid checkout binding', status: 403 };
    }
    // Another installation's session (shared Stripe account, restored copy): never touched here.
    if (await isForeignStripeMarker(readStripeInstanceMarker(session))) return { success: true, outcome: 'foreign' };
    const payment = await paymentOutcome(stripe, session, cancelAction);
    if (payment) return payment;
    // Expiring an open session also cancels an unfinished 3DS challenge.
    if (session.status === 'open') {
      try {
        await stripe.checkout.sessions.expire(sessionId);
      } catch (error) {
        // Stripe refuses expiration if confirmation finished after the first read.
        const failure = error as Stripe.errors.StripeError;
        if (failure?.code === 'resource_missing') return await missing();
        if (failure?.statusCode !== 400) throw error;
        const latest = await retrieve();
        if (!latest) return await missing();
        const outcome = await paymentOutcome(stripe, latest, cancelAction);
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

/** The tab's own session: the account's, or the one it started as a guest before signing in. A renewal has no guest one. */
export function ownCheckoutSessionId(clientSecret: unknown, token: unknown,
  owner: { userId: string | null; productId: string; renewal?: string }): string | null {
  return boundCheckoutSessionId(clientSecret, token, owner)
    ?? (owner.userId && !owner.renewal ? boundCheckoutSessionId(clientSecret, token, { userId: null, productId: owner.productId }) : null);
}

const accountSession = (id: string, userId: string | null, productId: string) =>
  ({ id, pair: { clientSecret: id, bindingToken: signCheckoutBinding({ stripeObjectId: id, userId, productId }) } });

/** Orders use normalize_purchase_contact on write. The placeholder never identifies a buyer. */
function confirmedCheckoutEmail(user: User) {
  const email = user.email_confirmed_at && user.email?.trim().toLowerCase();
  return email && email !== PENDING_GUEST_EMAIL ? email : null;
}

export async function pendingAccountSessions(supabase: ReturnType<typeof createAdminClient>, user: User, productId: string, guestsOnly = false) {
  const email = confirmedCheckoutEmail(user);
  const query = supabase.from('payment_transactions').select('id, session_id, user_id', { count: 'exact' })
    .eq('product_id', productId).eq('status', 'pending')
    .like('session_id', 'cs\\_%').is('metadata->sellf_renewal', null);
  if (!email) {
    if (guestsOnly) return [];
    query.eq('user_id', user.id);
  } else if (guestsOnly) query.is('user_id', null).eq('customer_email', email);
  else query.or(`user_id.eq.${user.id},and(user_id.is.null,customer_email.eq.${JSON.stringify(email)})`);
  const { data, error, count } = await query.order('user_id', { nullsFirst: false })
    .order('created_at', { ascending: false }).order('id', { ascending: false });
  if (error || data.length !== count) return null;
  return data.flatMap(({ id: orderId, session_id: id, user_id }) => id
    ? [{ orderId, ...accountSession(id, user_id, productId) }] : []);
}

/** The account list is frozen by the claim. Only guest orders can be read separately afterwards. */
export async function claimCheckout(supabase: ReturnType<typeof createAdminClient>, user: User, productId: string) {
  const { data, error } = await supabase.rpc('claim_checkout', { p_user_id: user.id, p_product_id: productId });
  if (error) return null;
  const [{ claim, session_ids }] = data;
  const guests = await pendingAccountSessions(supabase, user, productId, true);
  if (!guests) return null;
  return { claim, sessions: [...session_ids.map(id => accountSession(id, user.id, productId)), ...guests] };
}

/** The session whose seat, coupon use or sale unit counts as free for this buyer: the tab's while its order waits, else the newest on the account. */
export function holdingSessionId(own: string | null, pending: { id: string }[]): string | null {
  return pending.some(({ id }) => id === own) ? own : pending[0]?.id ?? own;
}

/** Before this tab orders again: null once its previous session can no longer charge, else why it has to wait. */
export async function releaseCheckoutSession(
  supabase: ReturnType<typeof createAdminClient>,
  previous: { clientSecret: unknown; bindingToken: unknown },
  cancelAction = false,
  /** The buyer's verified session: Stripe may no longer know it, while its pending order still holds the slot. */
  ownSessionId?: string | null,
): Promise<ReturnType<typeof checkoutExpirationProblem>> {
  const stripe = await getStripeServer().catch((error: unknown) => {
    console.error('[releaseCheckoutSession] Stripe unavailable:', error instanceof Error ? error.message : 'Unknown error');
    return null;
  });
  if (!stripe) return { status: 503, error: 'Payment system not configured' };
  return checkoutExpirationProblem(await expireBoundCheckoutSession(stripe, supabase, previous, cancelAction, ownSessionId));
}

/** Close a batch together, but report refusals in checkout order, regardless of Stripe response times. */
export async function releaseCheckoutSessions(db: ReturnType<typeof createAdminClient>,
  sessions: ReturnType<typeof accountSession>[], signedIn = true) {
  for (let i = 0; i < sessions.length; i += 5) {
    const results = await Promise.all(sessions.slice(i, i + 5).map(async ({ id, pair }) => {
      const problem = await releaseCheckoutSession(db, pair, false, id);
      return problem && { ...problem, cardSession: signedIn && problem.status === 409 ? pair : undefined };
    }));
    const first = results.find(Boolean);
    if (first) return first;
  }
  return null;
}

/** A guest may have supplied the address after the account opened its form. Settlement attaches the account
 * to the order, but the original checkout identity and the time of this order's grant stay on the row. */
export async function guestPaymentAtPay(db: ReturnType<typeof createAdminClient>, user: User, productId: string, sessionId: string) {
  const email = confirmedCheckoutEmail(user);
  if (!email) return null;
  const unavailable = { status: 503, error: 'Order unavailable' };
  const guests = await pendingAccountSessions(db, user, productId, true);
  if (!guests) return unavailable;
  const waiting = await releaseCheckoutSessions(db, guests);
  if (waiting) return waiting;
  const { data: current } = await db.from('payment_transactions').select('created_at').eq('session_id', sessionId).single();
  if (!current) return unavailable;
  // Grant times are compared here: in the database this JSON value is text, which orders by zone spelling.
  const { data, error } = await db.from('payment_transactions').select('session_id, access_terms')
    .eq('product_id', productId).eq('status', 'completed').eq('user_id', user.id).eq('customer_email', email)
    .like('session_id', 'cs\\_%').eq('metadata->>user_id', '').order('created_at', { ascending: false });
  if (error) return unavailable;
  const paid = data.find(row => Date.parse((row.access_terms as Record<string, { grantedAt?: string }> | null)
    ?.[`${user.id}:${productId}`]?.grantedAt ?? '') >= Date.parse(current.created_at!))?.session_id;
  if (!paid) return null;
  // The account's own form is closed first, so the buyer's next visit opens a new one.
  return await releaseCheckoutSessions(db, [accountSession(sessionId, user.id, productId)])
    ?? { status: 409, code: CHECKOUT_PAYMENT_PAID, error: 'Check the previous payment', cardSession: accountSession(paid, null, productId).pair };
}
