/**
 * Stripe subscription + invoice webhook handlers.
 *
 * Each handler is idempotent and dispatches a matching outgoing webhook so sellers
 * can hook their own email/CRM/notification flow.
 *
 * Idempotency contracts:
 *   - subscriptions.stripe_subscription_id is UNIQUE -> upsert is safe.
 *   - payment_transactions.stripe_invoice_id is UNIQUE -> insert collisions = already processed.
 *
 * @see /supabase/migrations/20260430142135_subscriptions_mvp.sql
 */

import { mailDeliveryConsent } from '@/lib/orders/delivery-consent-mail';
import type Stripe from 'stripe';
import type { createAdminClient, createPlatformClient } from '@/lib/supabase/admin';
import { isDemoMode, DEMO_MODE_ERROR } from '@/lib/demo-guard';
import { WebhookService } from '@/lib/services/webhook-service';
import { normalizePurchaseEmail } from '@/lib/checkout/normalize-email';
import { validateUUID } from '@/lib/validations/product';
import { purchaseEventMail } from '@/lib/events/mail';
import { scheduleGuestAccessMail } from '@/lib/auth/magic-link/retry';
import { mailOrderLicenses } from '@/lib/license-keys/license-mail';
import { issueLicense } from '@/lib/license-keys/issue';
import { revokeLicensesForOrder } from '@/lib/license-keys/revoke';
import type { LicenseRevocationReason } from '@/lib/license-keys/revoke';
import { taxMismatch } from '@/lib/stripe/buyer-tax-identity';
import { backfillBuyerDetails, BuyerSaveError } from '@/lib/payment/buyer-details';
import { captureAndPersistInvoiceTax } from '@/lib/services/tax-snapshot';
import { fromMinorUnits, minimumChargeAmount, toMinorUnits } from '@/lib/currency/minor-units';
import {
  getPaidInvoicePeriod,
  buildSubscriptionCreatedPayload,
  buildSubscriptionUpdatedPayload,
  buildSubscriptionCanceledPayload,
  buildSubscriptionTrialEndingPayload,
  buildSubscriptionRenewalUpcomingPayload,
  buildInvoicePaidPayload,
  buildInvoicePaymentFailedPayload,
} from '@/lib/services/subscription-webhook-payload';
import type { SubProductSummary, SubCustomerSummary } from '@/lib/services/subscription-webhook-payload';

type AdminClient = ReturnType<typeof createAdminClient>;
type PlatformClient = ReturnType<typeof createPlatformClient>;

interface HandlerResult {
  processed: boolean;
  message: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function periodStart(sub: Stripe.Subscription): string | null {
  const ts = sub.items.data[0]?.current_period_start;
  return ts ? new Date(ts * 1000).toISOString() : null;
}

function periodEnd(sub: Stripe.Subscription): string | null {
  const ts = sub.items.data[0]?.current_period_end;
  return ts ? new Date(ts * 1000).toISOString() : null;
}

function isoOrNull(unix: number | null | undefined): string | null {
  return unix || unix === 0 ? new Date(unix * 1000).toISOString() : null;
}

type ProductSummaryWithPrice = SubProductSummary & { stripe_price_id: string | null };

/** Product fields that decide which Stripe prices may bind to the product. */
interface ProductPriceBinding {
  stripe_product_id: string | null;
  allow_custom_price: boolean;
  custom_price_min: number | null;
}

async function fetchProductForSummary(
  supabase: AdminClient,
  productId: string
): Promise<{ summary: ProductSummaryWithPrice; binding: ProductPriceBinding } | null> {
  const { data } = await supabase
    .from('products')
    .select('id, name, slug, currency, recurring_price, billing_interval, billing_interval_count, stripe_price_id, stripe_product_id, allow_custom_price, custom_price_min')
    .eq('id', productId)
    .single();
  if (!data) return null;
  const { stripe_product_id, allow_custom_price, custom_price_min, ...summary } =
    data as ProductSummaryWithPrice & Partial<ProductPriceBinding>;
  return {
    summary,
    binding: {
      stripe_product_id: stripe_product_id ?? null,
      allow_custom_price: allow_custom_price === true,
      custom_price_min: custom_price_min ?? null,
    },
  };
}

/**
 * Resolve product UUID from Stripe subscription metadata. We persist this on
 * `subscription_data.metadata.product_id` at checkout time (Phase 2).
 */
function productIdFromSubscription(sub: Stripe.Subscription): string | null {
  return (sub.metadata?.product_id as string) || null;
}

async function findOrCreatePasswordlessUser(
  platformClient: PlatformClient,
  email: string
): Promise<string | null> {
  const normalizedEmail = normalizePurchaseEmail(email);

  const { data: existing, error: rpcErr } = await platformClient.rpc(
    'find_user_id_by_email',
    { p_email: normalizedEmail }
  );
  if (!rpcErr && typeof existing === 'string' && existing.length > 0) {
    return existing;
  }

  if (isDemoMode()) return null;

  const { data: created, error: createErr } = await platformClient.auth.admin.createUser({
    email: normalizedEmail,
    email_confirm: false,
  });
  if (createErr || !created.user) {
    // Race: another webhook created the user between RPC + create. Retry RPC once.
    const { data: again } = await platformClient.rpc('find_user_id_by_email', {
      p_email: normalizedEmail,
    });
    if (typeof again === 'string' && again.length > 0) return again;
    throw new Error(
      `findOrCreatePasswordlessUser failed: ${createErr?.message ?? 'no user returned'}`
    );
  }
  return created.user.id;
}

/** The account a signed-in checkout was started from; null for a guest or a deleted account. */
async function signedInBuyer(platformClient: PlatformClient, sub: Stripe.Subscription): Promise<{ id: string; email: string } | null> {
  const id = sub.metadata?.user_id;
  if (!id || !validateUUID(id).isValid) return null;
  const { data, error } = await platformClient.auth.admin.getUserById(id);
  if (error && error.status !== 404) throw new Error('Buyer account unavailable', { cause: error });
  return data.user?.email ? { id: data.user.id, email: data.user.email } : null;
}

async function ensureStripeCustomerMapping(
  supabase: AdminClient,
  userId: string,
  stripeCustomerId: string
): Promise<void> {
  const { error } = await supabase.from('stripe_customers').upsert(
    {
      user_id: userId,
      stripe_customer_id: stripeCustomerId,
      updated_at: new Date().toISOString(),
    },
    // An account keeps the Stripe customer it already has.
    { onConflict: 'user_id', ignoreDuplicates: true }
  );
  if (!error) return;
  // The Stripe customer is unique per account: it may already belong to another account.
  if (error.code === '23505') {
    const { data: holder } = await supabase.from('stripe_customers').select('user_id')
      .eq('stripe_customer_id', stripeCustomerId).maybeSingle();
    if (holder?.user_id === userId) return;
    console.warn('[ensureStripeCustomerMapping] Stripe customer %s belongs to another account; its mapping is kept', stripeCustomerId);
    return;
  }
  console.error('[ensureStripeCustomerMapping] upsert error:', error);
}

interface SubscriptionContext {
  userId: string;
  productId: string;
  product: SubProductSummary;
  email: string;
  stripeCustomerId: string;
  /**
   * Status of the existing public.subscriptions row at the moment
   * we resolved context, BEFORE this webhook's upsertSubscriptionRow
   * runs. Lets the caller decide based on the DB-known state instead of
   * the Stripe-API-side state which may be stale (cached / out-of-order
   * delivery). `null` for first webhook events.
   */
  priorStatus: string | null;
  /** The stored price, kept when an ending event arrives with another one; null otherwise. */
  keptPriceId: string | null;
}

type SubscriptionContextResult =
  | { ok: true; ctx: SubscriptionContext }
  | { ok: false; reason: string };

interface StripeItemPrice {
  unit_amount?: number | null;
  currency?: string;
  product?: string | { id: string } | null;
  recurring?: { interval?: string; interval_count?: number };
}

type PriceCheck = { ok: true } | { ok: false; reason: string };

function itemPrice(sub: Stripe.Subscription): StripeItemPrice | undefined {
  return (sub.items.data[0] as unknown as { price?: StripeItemPrice })?.price;
}

/**
 * ensure the Stripe subscription item actually matches the Sellf
 * product the metadata points at. `subscription.metadata.product_id` is a
 * mutable hint — anyone with a Stripe write key can change it. Cross-check the
 * Stripe-managed price (currency, recurring, unit amount) against our stored
 * product before we grant access.
 */
function validateStripePriceMatchesProduct(
  sub: Stripe.Subscription,
  product: SubProductSummary
): PriceCheck {
  const price = itemPrice(sub);
  if (!price) return { ok: false, reason: 'Stripe subscription has no price item' };

  const expectedAmount =
    product.recurring_price != null ? toMinorUnits(product.recurring_price, product.currency) : null;
  if (expectedAmount == null) {
    return { ok: false, reason: 'Sellf product is missing recurring_price' };
  }
  if (price.unit_amount !== expectedAmount) {
    return {
      ok: false,
      reason: `Price mismatch: Stripe=${price.unit_amount} vs product=${expectedAmount}`,
    };
  }

  return validateRecurringTerms(price, product);
}

/**
 * Buyer-chosen amounts are created with an ad-hoc price (price_data) on the
 * product's own Stripe Product, so bind by that Stripe Product and require
 * the amount to reach the product minimum.
 */
function validateCustomStripePriceMatchesProduct(
  sub: Stripe.Subscription,
  product: SubProductSummary,
  binding: ProductPriceBinding
): PriceCheck {
  const price = itemPrice(sub);
  if (!price) return { ok: false, reason: 'Stripe subscription has no price item' };

  const priceProduct = typeof price.product === 'string' ? price.product : price.product?.id;
  if (!binding.stripe_product_id || priceProduct !== binding.stripe_product_id) {
    return {
      ok: false,
      reason: `Stripe product mismatch: Stripe=${priceProduct ?? 'none'} vs product=${binding.stripe_product_id ?? 'none'}`,
    };
  }

  const minimumAmount = toMinorUnits(binding.custom_price_min ?? minimumChargeAmount(product.currency), product.currency);
  if (typeof price.unit_amount !== 'number' || price.unit_amount < minimumAmount) {
    return {
      ok: false,
      reason: `Amount below minimum: Stripe=${price.unit_amount} vs minimum=${minimumAmount}`,
    };
  }

  return validateRecurringTerms(price, product);
}

function validateRecurringTerms(price: StripeItemPrice, product: SubProductSummary): PriceCheck {
  if (price.currency && product.currency && price.currency.toLowerCase() !== product.currency.toLowerCase()) {
    return {
      ok: false,
      reason: `Currency mismatch: Stripe=${price.currency} vs product=${product.currency}`,
    };
  }

  const interval = price.recurring?.interval;
  if (product.billing_interval && interval !== product.billing_interval) {
    return {
      ok: false,
      reason: `Interval mismatch: Stripe=${interval} vs product=${product.billing_interval}`,
    };
  }
  const intervalCount = price.recurring?.interval_count ?? 1;
  if (product.billing_interval_count && intervalCount !== product.billing_interval_count) {
    return {
      ok: false,
      reason: `Interval count mismatch: Stripe=${intervalCount} vs product=${product.billing_interval_count}`,
    };
  }
  return { ok: true };
}

async function resolveSubscriptionContext(
  supabase: AdminClient,
  platformClient: PlatformClient,
  sub: Stripe.Subscription,
  email: string,
  // The event only ends a subscription: a stored one ends whatever its price or metadata now say.
  endOnly = false,
): Promise<SubscriptionContextResult> {
  // The first webhook for a given stripe_subscription_id stores the
  // product_id mapping in public.subscriptions. Subsequent events read
  // back the stored binding instead of trusting subscription.metadata, and
  // also load the per-sub stripe_price_id captured at first webhook so the
  // binding survives admin product-price rollover.
  const { data: existingSub } = await supabase
    .from('subscriptions')
    .select('id, product_id, stripe_price_id, user_id, status')
    .eq('stripe_subscription_id', sub.id)
    .maybeSingle();

  email = normalizePurchaseEmail(email);

  const metaProductId = productIdFromSubscription(sub);
  const subPriceId = (sub.items.data[0] as unknown as { price?: { id?: string } })?.price?.id;
  if (!subPriceId) {
    console.error('[resolveSubscriptionContext] subscription has no item price id', sub.id);
    return { ok: false, reason: 'Subscription item is missing a Stripe price id' };
  }

  const ending = endOnly && !!existingSub?.product_id && TERMINAL_STATUSES.has(sub.status);
  let productId: string;
  if (existingSub?.product_id) {
    // Binding exists. Trust it; metadata is informational only.
    productId = existingSub.product_id;
    if (!ending && metaProductId && metaProductId !== productId) {
      console.error(
        '[resolveSubscriptionContext] metadata_product_mismatch | sub=%s | bound_product=%s | metadata_product=%s',
        sub.id,
        productId,
        metaProductId
      );
      return {
        ok: false,
        reason: 'Subscription metadata mismatch with stored product binding',
      };
    }

    // If the bound stripe_price_id has changed, the new price must still
    // belong to the same Sellf product (admin rolled the product price).
    if (!ending && existingSub.stripe_price_id && existingSub.stripe_price_id !== subPriceId) {
      const { data: priceOwner } = await supabase
        .from('products')
        .select('id')
        .eq('stripe_price_id', subPriceId)
        .maybeSingle();
      if (!priceOwner || priceOwner.id !== productId) {
        console.error(
          '[resolveSubscriptionContext] price_owner_mismatch | sub=%s | bound_product=%s | new_price=%s | new_price_product=%s',
          sub.id,
          productId,
          subPriceId,
          priceOwner?.id ?? 'unknown'
        );
        return {
          ok: false,
          reason: 'Subscription price id changed to a price owned by a different product',
        };
      }
      // Same product, new price — accept and let upsert refresh the binding.
    }
  } else {
    // First event for this subscription. Establish binding from metadata.
    if (!metaProductId) {
      console.error('[resolveSubscriptionContext] missing metadata.product_id on sub', sub.id);
      return { ok: false, reason: 'Subscription missing metadata.product_id' };
    }
    productId = metaProductId;
  }

  const fetched = await fetchProductForSummary(supabase, productId);
  if (!fetched) {
    console.warn('[resolveSubscriptionContext] Subscription %s refers to product %s, which this shop does not have; event acknowledged without changes', sub.id, productId);
    return { ok: false, reason: 'Product not found' };
  }
  const product = fetched.summary;

  // First-event price-id check. Subsequent events use the per-sub binding
  // above, which is immune to product-level rollover. A product that allows
  // buyer-chosen amounts also accepts ad-hoc prices on its own Stripe Product.
  const isCustomAmountPrice =
    fetched.binding.allow_custom_price && subPriceId !== product.stripe_price_id;
  // A price this shop made for this product: the checkout was opened while it applied.
  const ownPrice = (itemPrice(sub) as { metadata?: Record<string, string> } | undefined)?.metadata?.sellf_product_id === productId;
  if (!existingSub && !ownPrice && !isCustomAmountPrice) {
    if (product.stripe_price_id && product.stripe_price_id !== subPriceId) {
      console.error(
        '[resolveSubscriptionContext] price_id_mismatch | sub=%s | sub_price=%s | product=%s | product_price=%s',
        sub.id,
        subPriceId,
        productId,
        product.stripe_price_id
      );
      return {
        ok: false,
        reason: 'Stripe price id does not match the bound product',
      };
    }
  }

  // Shape check ONLY for first events. After the per-sub binding is in
  // place, the historical pricing terms are immutable — comparing them
  // against the current (mutable) product would reject legitimate
  // subsequent webhooks for subscriptions whose product has since been edited.
  if (!existingSub && !ownPrice) {
    const priceCheck = isCustomAmountPrice
      ? validateCustomStripePriceMatchesProduct(sub, product, fetched.binding)
      : validateStripePriceMatchesProduct(sub, product);
    if (!priceCheck.ok) {
      console.error(
        '[resolveSubscriptionContext] STRIPE_PRICE_MISMATCH | sub=%s | product=%s | reason=%s',
        sub.id,
        productId,
        priceCheck.reason
      );
      return { ok: false, reason: priceCheck.reason };
    }
  }

  // Pin user_id to the first-event binding. A later invoice whose email
  // points at a different mailbox (Stripe-side email edit) must not move
  // the subscription to a freshly-materialized user — same rationale as
  // product_id and stripe_price_id pinning above.
  // A signed-in checkout names its account in server-written metadata, so that account and its own
  // address are used; the Stripe e-mail decides only for guests.
  const buyer = await signedInBuyer(platformClient, sub);
  if (buyer && (!existingSub?.user_id || existingSub.user_id === buyer.id)) email = normalizePurchaseEmail(buyer.email);
  const userId = existingSub?.user_id ?? buyer?.id ?? await findOrCreatePasswordlessUser(platformClient, email);
  if (!userId) return { ok: false, reason: DEMO_MODE_ERROR };
  const stripeCustomerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
  // Only a purchase made by the account itself links a Stripe customer to it.
  if (buyer?.id === userId) await ensureStripeCustomerMapping(supabase, userId, stripeCustomerId);
  const priorStatus = existingSub?.status ?? null;
  return {
    ok: true,
    ctx: { userId, productId, product, email, stripeCustomerId, priorStatus, keptPriceId: ending ? existingSub!.stripe_price_id : null },
  };
}

/**
 * A guest's subscription that never started (unpaid, or ended with no paid invoice and no trial)
 * gets no account, row or seller event. Not for invoice.paid: a paid invoice is the start.
 */
async function neverStartedGuestSubscription(
  sub: Stripe.Subscription, supabase: AdminClient, platformClient: PlatformClient, stripe: Stripe,
): Promise<boolean> {
  if (sub.status !== 'incomplete' && sub.status !== 'incomplete_expired' && sub.status !== 'canceled') return false;
  const stored = await supabase.from('subscriptions').select('id').eq('stripe_subscription_id', sub.id).maybeSingle();
  if (stored.error) throw new Error('Stored subscription unavailable');
  if (stored.data || await signedInBuyer(platformClient, sub)) return false;
  if (sub.status !== 'canceled') return true;
  if (sub.trial_end) return false;
  return !(await stripe.invoices.list({ subscription: sub.id, status: 'paid', limit: 1 })).data.length;
}

const neverStarted = (sub: Stripe.Subscription): HandlerResult => ({ processed: true, message: `Subscription never started: ${sub.id}` });

/** An expired checkout leaves no buyer-typed fields behind; false when it must be retried. */
async function removeExpiredCheckoutFields(supabase: AdminClient, sub: Stripe.Subscription, productId: string): Promise<boolean> {
  if (sub.status !== 'incomplete_expired') return true;
  const { error } = await supabase.from('subscription_checkout_fields').delete()
    .eq('product_id', productId).eq('reference', sub.metadata.sf_attr_ref ?? sub.id);
  return !error;
}

/** Sent once per subscription, when it starts working: the delivery key drops repeats and the parallel event. */
async function announceSubscriptionCreated(supabase: AdminClient, ctx: SubscriptionContext, sub: Stripe.Subscription): Promise<void> {
  const payload = buildSubscriptionCreatedPayload({
    customer: customerSummary(ctx.userId, ctx.email),
    product: ctx.product,
    subscription: sub,
  });
  await WebhookService.trigger('subscription.created', payload, supabase, payload.product.id, sub.id);
}

async function upsertSubscriptionRow(
  supabase: AdminClient,
  ctx: SubscriptionContext,
  sub: Stripe.Subscription
): Promise<string | null> {
  const subPriceId = (sub.items.data[0] as unknown as { price?: { id?: string } })?.price?.id ?? null;
  const { data, error } = await supabase
    .from('subscriptions')
    .upsert(
      {
        user_id: ctx.userId,
        product_id: ctx.productId,
        stripe_customer_id: ctx.stripeCustomerId,
        stripe_subscription_id: sub.id,
        product_summary: {
          id: ctx.product.id, name: ctx.product.name, slug: ctx.product.slug,
          currency: itemPrice(sub)?.currency?.toUpperCase() ?? ctx.product.currency,
          recurring_price: itemPrice(sub)?.unit_amount != null
            ? fromMinorUnits(itemPrice(sub)!.unit_amount!, itemPrice(sub)!.currency ?? ctx.product.currency) : ctx.product.recurring_price ?? null,
          billing_interval: ctx.product.billing_interval ?? null,
          billing_interval_count: ctx.product.billing_interval_count ?? null,
        },
        // per-sub binding survives product-level price rollover.
        stripe_price_id: ctx.keptPriceId ?? subPriceId,
        status: sub.status,
        current_period_start: periodStart(sub),
        current_period_end: periodEnd(sub),
        cancel_at_period_end: sub.cancel_at_period_end,
        canceled_at: isoOrNull(sub.canceled_at),
        trial_end: isoOrNull(sub.trial_end),
        latest_invoice_id:
          typeof sub.latest_invoice === 'string'
            ? sub.latest_invoice
            : sub.latest_invoice?.id ?? null,
        metadata: sub.metadata ?? {},
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'stripe_subscription_id' }
    )
    .select('id')
    .single();
  if (error) {
    console.error('[upsertSubscriptionRow] error:', error);
    return null;
  }
  return data?.id ?? null;
}

/**
 * Subscription statuses for which the customer should hold
 * `user_product_access`. Other statuses (incomplete, past_due, paused,
 * canceled, incomplete_expired, unpaid) leave access unchanged here —
 * they are handled by handleSubscriptionDeleted / handleInvoicePaymentFailed
 * or remain pending until the next state change.
 */
const STATUSES_GRANTING_ACCESS: ReadonlySet<Stripe.Subscription.Status> = new Set([
  'trialing',
  'active',
]);

/**
 * Subscription statuses past the access lifecycle. A late invoice.paid
 * (Stripe out-of-order delivery, or a retry under RETRIABLE_EVENTS) for
 * a subscription in one of these states must book the revenue row but
 * not re-grant access — the customer is no longer entitled.
 */
const TERMINAL_STATUSES: ReadonlySet<Stripe.Subscription.Status> = new Set([
  'canceled',
  'incomplete_expired',
  'unpaid',
]);

/** Stripe never reopens these; the database keeps a stored row in them (keep_ended_subscription_ended). */
const ENDED_STATUSES: ReadonlySet<string> = new Set(['canceled', 'incomplete_expired']);

/** The stored row ended while this event's snapshot was being handled (concurrent cancellation). */
async function endedMeanwhile(supabase: AdminClient, subscriptionRowId: string, snapshot: Stripe.Subscription): Promise<boolean> {
  if (ENDED_STATUSES.has(snapshot.status)) return false;
  const { data, error } = await supabase.from('subscriptions').select('status').eq('id', subscriptionRowId).maybeSingle();
  if (error) throw new Error('Subscription status unavailable');
  return ENDED_STATUSES.has(data?.status ?? '');
}

/**
 * Subscription events can be delivered out of order. Once the stored row is in
 * a terminal state, an event snapshot claiming otherwise may be older than the
 * one that ended it, so the live Stripe state decides. The same for `incomplete`
 * over a row that already left it: Stripe never returns a subscription there.
 */
async function currentSubscriptionState(
  sub: Stripe.Subscription,
  priorStatus: string | null,
  stripe: Stripe
): Promise<Stripe.Subscription> {
  const storedTerminal =
    priorStatus !== null && TERMINAL_STATUSES.has(priorStatus as Stripe.Subscription.Status);
  const leftIncomplete = sub.status === 'incomplete' && priorStatus !== null && priorStatus !== 'incomplete';
  if (!leftIncomplete && (!storedTerminal || TERMINAL_STATUSES.has(sub.status))) return sub;
  return stripe.subscriptions.retrieve(sub.id);
}

interface AccessMutationResult {
  ok: boolean;
  reason?: string;
}

/**
 * The subscription leaves the access lifecycle. If the access row is linked to it,
 * the database decides what follows (release_subscription_access): another running
 * subscription, any other source of the access, the paid deadline, or removal.
 *
 * Returns `{ ok: false }` on any DB error so callers can decide whether
 * to escalate (force a Stripe retry) or log and continue.
 */
export async function revokeUserProductAccessForSubscription(
  supabase: AdminClient,
  userId: string,
  productId: string,
  subscriptionRowId: string,
  paidExpiresAt?: string
): Promise<AccessMutationResult> {
  const { data: accessRow, error: accessErr } = await supabase
    .from('user_product_access')
    .select('id, subscription_id')
    .eq('user_id', userId)
    .eq('product_id', productId)
    .maybeSingle();
  if (accessErr) {
    console.error('[revokeUserProductAccess] access lookup error:', accessErr);
    return { ok: false, reason: 'access lookup failed' };
  }

  if (!accessRow || accessRow.subscription_id !== subscriptionRowId) {
    return { ok: true };
  }

  const { error } = await supabase.rpc('release_subscription_access', {
    p_access_id: accessRow.id, p_subscription_id: subscriptionRowId, p_paid_until: paidExpiresAt,
  });
  if (error) {
    console.error('[revokeUserProductAccess] release error:', error);
    return { ok: false, reason: 'access release failed' };
  }
  return { ok: true };
}

/**
 * Insert or refresh the `user_product_access` row for (user_id, product_id),
 * pointing it at the supplied subscription row. Idempotent: at most one row
 * per (user_id, product_id) by UNIQUE constraint.
 *
 * Returns `{ ok: false }` on any DB error so callers can decide whether
 * to escalate (force a Stripe retry on retriable events) or log and
 * continue (best-effort on subscription.created/updated).
 */
export async function upsertUserProductAccess(
  supabase: AdminClient,
  userId: string,
  productId: string,
  subscriptionRowId: string
): Promise<AccessMutationResult> {
  const { data: existingAccess, error: lookupErr } = await supabase
    .from('user_product_access')
    .select('id, subscription_id')
    .eq('user_id', userId)
    .eq('product_id', productId)
    .maybeSingle();
  if (lookupErr) {
    console.error('[upsertUserProductAccess] lookup error:', lookupErr);
    return { ok: false, reason: 'access lookup failed' };
  }
  // Already linked: repeated subscription/invoice events change nothing, so no access.updated.
  // A renewed period is announced once by the subscriptions period trigger (W147-3).
  if (existingAccess?.subscription_id === subscriptionRowId) return { ok: true };
  if (existingAccess) {
    const { error: updateErr } = await supabase
      .from('user_product_access')
      .update({
        subscription_id: subscriptionRowId,
        access_expires_at: null,
        expiry_notified_at: null,
        access_granted_at: new Date().toISOString(),
      })
      .eq('id', existingAccess.id);
    if (updateErr) {
      console.error('[upsertUserProductAccess] update error:', updateErr);
      return { ok: false, reason: 'access update failed' };
    }
    return { ok: true };
  }
  const { error: insertErr } = await supabase.from('user_product_access').insert({
    user_id: userId,
    product_id: productId,
    subscription_id: subscriptionRowId,
    access_granted_at: new Date().toISOString(),
    grant_source: 'subscription',
  });
  if (insertErr?.code === '23505') {
    const winner = await supabase.from('user_product_access').select('subscription_id')
      .eq('user_id', userId).eq('product_id', productId).maybeSingle();
    if (!winner.error && winner.data?.subscription_id === subscriptionRowId) return { ok: true };
  }
  if (insertErr) {
    console.error('[upsertUserProductAccess] insert error:', insertErr);
    return { ok: false, reason: 'access insert failed' };
  }
  return { ok: true };
}

function customerSummary(userId: string, email: string): SubCustomerSummary {
  return { email, userId };
}

function customerEmailFromInvoiceOrSub(
  invoice?: Stripe.Invoice,
  sub?: Stripe.Subscription
): string | null {
  if (invoice?.customer_email) return invoice.customer_email;
  if (typeof invoice?.customer === 'object' && invoice?.customer && !invoice.customer.deleted) {
    return invoice.customer.email ?? null;
  }
  if (sub && typeof sub.customer === 'object' && !sub.customer.deleted) {
    return sub.customer.email ?? null;
  }
  return null;
}

/**
 * The buyer's address for an update or deletion. Stripe may no longer have the customer or its address
 * (a deleted customer ends its subscriptions): an end of a stored subscription then uses the stored account.
 */
async function buyerEmail(
  sub: Stripe.Subscription, supabase: AdminClient, platformClient: PlatformClient, stripe: Stripe,
): Promise<{ email: string } | { failure: string }> {
  let email = customerEmailFromInvoiceOrSub(undefined, sub);
  if (email) return { email };
  const customer = await stripe.customers.retrieve(typeof sub.customer === 'string' ? sub.customer : sub.customer.id);
  email = customer.deleted ? null : customer.email ?? null;
  if (email) return { email };
  if (TERMINAL_STATUSES.has(sub.status)) {
    const stored = await supabase.from('subscriptions').select('id, user_id').eq('stripe_subscription_id', sub.id).maybeSingle();
    if (stored.error) return { failure: 'Stored subscription unavailable' };
    if (stored.data?.user_id) {
      const { data } = await platformClient.auth.admin.getUserById(stored.data.user_id);
      if (data.user?.email) return { email: data.user.email };
      const order = await supabase.from('payment_transactions').select('customer_email')
        .eq('subscription_id', stored.data.id).in('status', ['completed', 'partially_refunded'])
        .not('customer_email', 'is', null).neq('customer_email', '')
        .order('created_at', { ascending: false }).order('id').limit(1).maybeSingle();
      if (order.error) return { failure: 'Subscription order email unavailable' };
      if (order.data?.customer_email) return { email: order.data.customer_email };
    }
  }
  return { failure: customer.deleted ? 'Customer is deleted' : 'No email on customer' };
}

// ---------------------------------------------------------------------------
// customer.subscription.created
// ---------------------------------------------------------------------------

export async function handleSubscriptionCreated(
  sub: Stripe.Subscription,
  supabase: AdminClient,
  platformClient: PlatformClient,
  stripe: Stripe
): Promise<HandlerResult> {
  if (await neverStartedGuestSubscription(sub, supabase, platformClient, stripe)) return neverStarted(sub);
  let email = customerEmailFromInvoiceOrSub(undefined, sub);
  if (!email) {
    const customer = await stripe.customers.retrieve(
      typeof sub.customer === 'string' ? sub.customer : sub.customer.id
    );
    if (customer.deleted) return { processed: false, message: 'Customer is deleted' };
    email = customer.email ?? null;
  }
  if (!email) return { processed: false, message: 'No email on customer' };

  const ctxResult = await resolveSubscriptionContext(supabase, platformClient, sub, email);
  if (!ctxResult.ok) return { processed: false, message: ctxResult.reason };
  const ctx = ctxResult.ctx;

  const current = await currentSubscriptionState(sub, ctx.priorStatus, stripe);
  const subscriptionRowId = await upsertSubscriptionRow(supabase, ctx, current);

  // Stripe doesn't issue an invoice during a default-behavior trial, so
  // invoice.paid won't grant access until the trial ends. Grant on the
  // create event for trialing/active so the customer gets access immediately.
  // Best-effort: a transient failure here is recoverable by the next
  // invoice.paid (retriable) or by a subsequent customer.subscription.updated.
  if (subscriptionRowId && STATUSES_GRANTING_ACCESS.has(current.status)) {
    const r = await upsertUserProductAccess(supabase, ctx.userId, ctx.productId, subscriptionRowId);
    if (!r.ok) {
      console.warn('[handleSubscriptionCreated] access grant failed (best-effort):', r.reason);
    }
  }

  if (STATUSES_GRANTING_ACCESS.has(sub.status)) await announceSubscriptionCreated(supabase, ctx, current);

  return { processed: true, message: `Subscription created: ${sub.id}` };
}

// ---------------------------------------------------------------------------
// customer.subscription.updated
// ---------------------------------------------------------------------------

export async function handleSubscriptionUpdated(
  sub: Stripe.Subscription,
  supabase: AdminClient,
  platformClient: PlatformClient,
  stripe: Stripe,
  previousAttributes?: Partial<Stripe.Subscription>,
  /** Stripe event id: a redelivered event sends nothing twice. */
  eventId?: string
): Promise<HandlerResult> {
  if (await neverStartedGuestSubscription(sub, supabase, platformClient, stripe)) {
    const productId = productIdFromSubscription(sub);
    return !productId || await removeExpiredCheckoutFields(supabase, sub, productId)
      ? neverStarted(sub) : { processed: false, message: 'Checkout fields cleanup unavailable' };
  }
  const buyer = await buyerEmail(sub, supabase, platformClient, stripe);
  if ('failure' in buyer) return { processed: false, message: buyer.failure };
  const email = buyer.email;

  const ctxResult = await resolveSubscriptionContext(supabase, platformClient, sub, email, true);
  if (!ctxResult.ok) return { processed: false, message: ctxResult.reason };
  const ctx = ctxResult.ctx;

  const current = await currentSubscriptionState(sub, ctx.priorStatus, stripe);
  const subscriptionRowId = await upsertSubscriptionRow(supabase, ctx, current);
  if (!await removeExpiredCheckoutFields(supabase, current, ctx.productId)) {
    return { processed: false, message: 'Checkout fields cleanup unavailable' };
  }
  // A cancellation handled meanwhile has the last word: this older snapshot changes nothing.
  if (subscriptionRowId && await endedMeanwhile(supabase, subscriptionRowId, current)) {
    return { processed: true, message: `Subscription already ended, older update ignored: ${sub.id}` };
  }

  if (subscriptionRowId && isUnpaid(current)
    && !await applyUnpaidGrace(supabase, stripe, await stripe.subscriptions.retrieve(current.id), subscriptionRowId)) {
    return { processed: false, message: 'Payment grace unavailable' };
  }

  // Mirror the create-event grant for transitions like incomplete -> active,
  // past_due -> active, or trialing -> active. Without this, the customer
  // is paywalled until the next invoice.paid lands. customer.subscription.updated
  // is in RETRIABLE_EVENTS so a transient failure forces a Stripe redelivery;
  // upsertUserProductAccess is idempotent, so the redelivery either lands
  // the grant or no-ops on the existing row.
  if (subscriptionRowId && STATUSES_GRANTING_ACCESS.has(current.status)) {
    const r = await upsertUserProductAccess(supabase, ctx.userId, ctx.productId, subscriptionRowId);
    if (!r.ok) {
      console.error('[handleSubscriptionUpdated] access grant failed:', r.reason);
      return { processed: false, message: `Access grant failed: ${r.reason}` };
    }
  }

  // Mirror handleSubscriptionDeleted on the revocation axis. Stripe's
  // default dunning (mark-as-unpaid) leaves a sub at 'unpaid' indefinitely
  // without firing customer.subscription.deleted, so the update event is
  // the only signal we get for that transition. incomplete_expired follows
  // the same rule. Escalate on failure so the Stripe retry actually
  // revokes access — there is no fall-back event to recover from.
  if (subscriptionRowId && TERMINAL_STATUSES.has(current.status) && current.status !== 'canceled') {
    const r = await revokeUserProductAccessForSubscription(
      supabase,
      ctx.userId,
      ctx.productId,
      subscriptionRowId,
    );
    if (!r.ok) {
      console.error('[handleSubscriptionUpdated] access revoke failed:', r.reason);
      return { processed: false, message: `Access revoke failed: ${r.reason}` };
    }
    // Ended unpaid: end of access is end of license, reported like access.revoked (`expired`).
    if (!await revokeSubscriptionLicenses(supabase, subscriptionRowId, ctx.productId, 'expired')) {
      return { processed: false, message: 'Subscription license revocation failed' };
    }
  }

  const canceled = current.status === 'canceled'
    ? await applyCanceledSubscription(current, supabase, stripe, subscriptionRowId, ctx) : null;
  if (canceled && !canceled.processed) return canceled;

  if (previousAttributes?.status === 'incomplete' && STATUSES_GRANTING_ACCESS.has(sub.status)) {
    await announceSubscriptionCreated(supabase, ctx, current);
  }

  const payload = buildSubscriptionUpdatedPayload({
    customer: customerSummary(ctx.userId, ctx.email),
    product: ctx.product,
    subscription: current,
    paidPeriodEnd: canceled ? canceled.paidPeriodEnd : await resolvePaidSubscriptionEnd(current, stripe),
    previousAttributes,
    eventSubscription: sub,
  });
  // Stripe also reports changes outside the contract (latest_invoice, default_payment_method,
  // e.g. right after checkout); with nothing an integrator can read there is no event to send.
  if (previousAttributes !== undefined && payload.subscription.changedFields.length === 0) {
    return { processed: true, message: `Subscription updated without contract changes: ${sub.id}` };
  }
  await WebhookService.trigger('subscription.updated', payload, supabase, payload.product.id, eventId);

  return { processed: true, message: `Subscription updated: ${sub.id}` };
}

// ---------------------------------------------------------------------------
// customer.subscription.deleted (final cancel)
// ---------------------------------------------------------------------------

async function applyCanceledSubscription(
  sub: Stripe.Subscription, supabase: AdminClient, stripe: Stripe,
  subscriptionRowId: string | null, ctx: { userId: string; productId: string },
): Promise<HandlerResult & { paidPeriodEnd?: number | null }> {
  if (!subscriptionRowId) return { processed: false, message: 'Subscription row unavailable' };
  const paidPeriod = await resolvePaidSubscriptionPeriod(sub, stripe);
  let paidPeriodEnd = paidPeriod?.end ?? null;
  const { data: payments, error } = await supabase.from('payment_transactions')
    .select('stripe_invoice_id, refunded_amount, status').eq('subscription_id', subscriptionRowId);
  if (error) return { processed: false, message: 'Subscription payments lookup failed' };
  const currentPayment = payments?.find(payment => payment.stripe_invoice_id === paidPeriod?.invoiceId);
  const refunded = (currentPayment?.refunded_amount ?? 0) > 0;
  const reversed = refunded || currentPayment?.status === 'disputed';
  if (reversed || (paidPeriodEnd != null && paidPeriodEnd <= (sub.ended_at ?? sub.canceled_at ?? 0))) paidPeriodEnd = null;
  const savedPeriod = await supabase.from('subscriptions').update({
    paid_access_expires_at: paidPeriodEnd ? new Date(paidPeriodEnd * 1000).toISOString() : null,
    paid_access_invoice_id: paidPeriodEnd ? paidPeriod!.invoiceId : null,
  }).eq('id', subscriptionRowId);
  if (savedPeriod.error) return { processed: false, message: 'Paid subscription period unavailable' };
  if (paidPeriodEnd && !reversed) {
    // Only shorten existing grants: a refund or dispute may already have removed them.
    const expiresAt = new Date(paidPeriodEnd * 1000).toISOString();
    const access = await revokeUserProductAccessForSubscription(supabase, ctx.userId, ctx.productId, subscriptionRowId, expiresAt);
    if (!access.ok) return { processed: false, message: 'Subscription access expiry failed' };
    const orders = (payments ?? []).flatMap(payment => payment.stripe_invoice_id ? [payment.stripe_invoice_id] : []);
    if (orders.length) {
      // 'license.updated' is captured by the database when expiry changes.
      const licenses = await supabase.from('issued_licenses').update({ expires_at: expiresAt })
        .eq('product_id', ctx.productId).in('order_id', orders)
        // A licence suspended by a dispute gets the end too, so it cannot come back without one.
        .or('revoked_at.is.null,revoked_by_dispute_id.not.is.null')
        .or(`expires_at.is.null,expires_at.gt.${expiresAt}`);
      if (licenses.error) return { processed: false, message: 'Subscription license expiry failed' };
    }
  } else {
    const result = await revokeUserProductAccessForSubscription(supabase, ctx.userId, ctx.productId, subscriptionRowId);
    if (!result.ok) return { processed: false, message: `Access revoke failed: ${result.reason}` };
    // A cancellation caused by a refund or dispute revokes only the refunded payments' licenses as
    // `refund`; every other invoice license, and all of them on a natural end, ends as
    // `subscription_cancelled` (E3-B9).
    const refundedOrders = reversed ? (payments ?? []).flatMap(payment =>
      payment.stripe_invoice_id && (payment.refunded_amount ?? 0) > 0 ? [payment.stripe_invoice_id] : []) : [];
    try {
      if (refundedOrders.length) await revokeLicensesForOrder(supabase, { productId: ctx.productId, orderIds: refundedOrders, reason: 'refund' });
    } catch {
      return { processed: false, message: 'Subscription license revocation failed' };
    }
    if (!await revokeSubscriptionLicenses(supabase, subscriptionRowId, ctx.productId, 'subscription_cancelled')) {
      return { processed: false, message: 'Subscription license revocation failed' };
    }
  }

  return { processed: true, message: 'Cancellation applied', paidPeriodEnd };
}

export async function handleSubscriptionDeleted(
  sub: Stripe.Subscription,
  supabase: AdminClient,
  platformClient: PlatformClient,
  stripe: Stripe,
  eventId?: string
): Promise<HandlerResult> {
  if (await neverStartedGuestSubscription(sub, supabase, platformClient, stripe)) return neverStarted(sub);
  const buyer = await buyerEmail(sub, supabase, platformClient, stripe);
  if ('failure' in buyer) return { processed: false, message: buyer.failure };
  const email = buyer.email;

  const ctxResult = await resolveSubscriptionContext(supabase, platformClient, sub, email, true);
  if (!ctxResult.ok) return { processed: false, message: ctxResult.reason };
  const ctx = ctxResult.ctx;

  const subscriptionRowId = await upsertSubscriptionRow(supabase, ctx, sub);

  const applied = await applyCanceledSubscription(sub, supabase, stripe, subscriptionRowId, ctx);
  if (!applied.processed) return applied;
  const paidPeriodEnd = applied.paidPeriodEnd;

  const payload = buildSubscriptionCanceledPayload({
    customer: customerSummary(ctx.userId, ctx.email),
    product: ctx.product,
    subscription: sub,
    paidPeriodEnd,
  });
  await WebhookService.trigger('subscription.canceled', payload, supabase, payload.product.id, eventId);

  return { processed: true, message: `Subscription canceled: ${sub.id}` };
}

// ---------------------------------------------------------------------------
// customer.subscription.trial_will_end
// ---------------------------------------------------------------------------

export async function handleSubscriptionTrialWillEnd(
  sub: Stripe.Subscription,
  supabase: AdminClient,
  platformClient: PlatformClient,
  stripe: Stripe,
  eventId?: string
): Promise<HandlerResult> {
  let email = customerEmailFromInvoiceOrSub(undefined, sub);
  if (!email) {
    const customer = await stripe.customers.retrieve(
      typeof sub.customer === 'string' ? sub.customer : sub.customer.id
    );
    if (customer.deleted) return { processed: false, message: 'Customer is deleted' };
    email = customer.email ?? null;
  }
  if (!email) return { processed: false, message: 'No email on customer' };

  const ctxResult = await resolveSubscriptionContext(supabase, platformClient, sub, email);
  if (!ctxResult.ok) return { processed: false, message: ctxResult.reason };
  const ctx = ctxResult.ctx;

  const payload = buildSubscriptionTrialEndingPayload({
    customer: customerSummary(ctx.userId, ctx.email),
    product: ctx.product,
    subscription: sub,
  });
  await WebhookService.trigger('subscription.trial_ending', payload, supabase, payload.product.id, eventId);

  return { processed: true, message: `Trial ending soon: ${sub.id}` };
}

// ---------------------------------------------------------------------------
// invoice.upcoming
// ---------------------------------------------------------------------------

/** Revokes the licenses issued for a subscription's invoices; false when it must be retried. */
async function revokeSubscriptionLicenses(
  supabase: AdminClient,
  subscriptionRowId: string,
  productId: string,
  reason: LicenseRevocationReason,
): Promise<boolean> {
  const { data: invoices, error } = await supabase.from('payment_transactions')
    .select('stripe_invoice_id').eq('subscription_id', subscriptionRowId).not('stripe_invoice_id', 'is', null);
  if (error) return false;
  try {
    await revokeLicensesForOrder(supabase, { productId, orderIds: (invoices ?? []).map(row => row.stripe_invoice_id), reason });
    return true;
  } catch {
    return false;
  }
}

/** Days before a renewal when subscription.renewal_upcoming reaches integrators. */
export const RENEWAL_NOTICE_DAYS = 3;

function renewalNoticeAt(invoice: Stripe.Invoice, sub: Stripe.Subscription): Date | null {
  const renewal = invoice.next_payment_attempt ?? sub.items.data[0]?.current_period_end ?? null;
  return renewal ? new Date((renewal - RENEWAL_NOTICE_DAYS * 24 * 3600) * 1000) : null;
}

export async function handleInvoiceUpcoming(
  invoice: Stripe.Invoice,
  supabase: AdminClient,
  platformClient: PlatformClient,
  stripe: Stripe,
  eventId?: string
): Promise<HandlerResult> {
  const subscriptionId = extractSubscriptionId(invoice);
  if (!subscriptionId) {
    return { processed: true, message: 'Skipped: upcoming invoice not tied to a subscription' };
  }

  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  if (await neverStartedGuestSubscription(sub, supabase, platformClient, stripe)) return neverStarted(sub);
  let email = customerEmailFromInvoiceOrSub(invoice, sub);
  if (!email) {
    if (!invoice.customer) return { processed: false, message: 'No customer on upcoming invoice' };
    const customer = await stripe.customers.retrieve(
      typeof invoice.customer === 'string' ? invoice.customer : invoice.customer.id
    );
    if (customer.deleted) return { processed: false, message: 'Customer is deleted' };
    email = customer.email ?? null;
  }
  if (!email) return { processed: false, message: 'No email on upcoming invoice' };

  const ctxResult = await resolveSubscriptionContext(supabase, platformClient, sub, email);
  if (!ctxResult.ok) return { processed: false, message: ctxResult.reason };
  const ctx = ctxResult.ctx;

  const subscriptionRowId = await upsertSubscriptionRow(supabase, ctx, sub);

  const payload = buildSubscriptionRenewalUpcomingPayload({
    customer: customerSummary(ctx.userId, ctx.email),
    product: ctx.product,
    subscription: sub,
    invoice,
  });
  // Stripe sends invoice.upcoming as soon as the renewal falls inside the account's window,
  // which on our account means right after checkout (ZMIERZONE: 7-day trial and 30 days ahead).
  // Outside the notice window the warning is stored and emitted when due (W147-12).
  const noticeAt = renewalNoticeAt(invoice, sub);
  if (subscriptionRowId && noticeAt && noticeAt.getTime() > Date.now()) {
    const { error } = await supabase.from('subscriptions')
      .update({ renewal_notice_at: noticeAt.toISOString(), renewal_notice_payload: JSON.parse(JSON.stringify(payload)) })
      .eq('id', subscriptionRowId);
    if (error) return { processed: false, message: 'Renewal notice unavailable' };
    return { processed: true, message: `Subscription renewal notice scheduled: ${subscriptionId}` };
  }
  await WebhookService.trigger('subscription.renewal_upcoming', payload, supabase, payload.product.id, eventId);

  return { processed: true, message: `Subscription renewal upcoming: ${subscriptionId}` };
}

// ---------------------------------------------------------------------------
// invoice.paid (source of truth for user_product_access)
// ---------------------------------------------------------------------------

export async function handleInvoicePaid(
  invoice: Stripe.Invoice,
  supabase: AdminClient,
  platformClient: PlatformClient,
  stripe: Stripe
): Promise<HandlerResult> {
  const subscriptionId = extractSubscriptionId(invoice);
  if (!subscriptionId) {
    return { processed: true, message: 'Skipped: invoice not tied to a subscription' };
  }

  // Remember whether the invoice was already booked. We still resolve its
  // subscription context so a prior license-issuance failure can be retried.
  const invoiceColumns = 'id, order_number, fulfillment_pending, custom_field_values, delivery_consent, metadata';
  const { data: existingTx } = await supabase
    .from('payment_transactions')
    .select(invoiceColumns)
    .eq('stripe_invoice_id', invoice.id!)
    .maybeSingle();

  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  let email = customerEmailFromInvoiceOrSub(invoice, sub);
  if (!email) {
    const customer = await stripe.customers.retrieve(
      typeof invoice.customer === 'string' ? invoice.customer : invoice.customer!.id
    );
    if (customer.deleted) return { processed: false, message: 'Customer is deleted' };
    email = customer.email ?? null;
  }
  if (!email) return { processed: false, message: 'No email on invoice or customer' };

  const ctxResult = await resolveSubscriptionContext(supabase, platformClient, sub, email);
  if (!ctxResult.ok) return { processed: false, message: ctxResult.reason };
  const ctx = ctxResult.ctx;

  const subscriptionRowId = await upsertSubscriptionRow(supabase, ctx, sub);
  if (!subscriptionRowId) {
    return { processed: false, message: 'Could not upsert subscription row' };
  }

  const stripeSideTerminal = TERMINAL_STATUSES.has(sub.status);
  const dbSideTerminal =
    ctx.priorStatus !== null &&
    TERMINAL_STATUSES.has(ctx.priorStatus as Stripe.Subscription.Status);

  const paymentIntentId = await resolveInvoicePaymentIntentId(invoice, stripe);
  let session: Stripe.Checkout.Session | undefined;
  let buyerSourceError: unknown;
  try {
    session = (await stripe.checkout.sessions.list({ subscription: sub.id, limit: 1 })).data[0];
  } catch (error) { buyerSourceError = error; }
  const checkoutFields = await supabase.from('subscription_checkout_fields').select('reference, custom_field_values, delivery_consent')
    .eq('product_id', ctx.productId).in('reference', [sub.metadata.sf_attr_ref ?? sub.id, session?.id ?? paymentIntentId ?? invoice.id!]).maybeSingle();
  let previousOrder = await supabase.from('payment_transactions').select('custom_field_values, fulfillment_pending')
    .eq('subscription_id', subscriptionRowId).order('created_at', { ascending: true }).limit(1).maybeSingle();
  if (checkoutFields.error || previousOrder.error) return { processed: false, message: 'Checkout fields unavailable' };
  if (previousOrder.data?.fulfillment_pending === true && !Object.keys(previousOrder.data.custom_field_values ?? {}).length) {
    previousOrder = await supabase.from('payment_transactions').select('custom_field_values, fulfillment_pending')
      .eq('subscription_id', subscriptionRowId).neq('custom_field_values', '{}').order('created_at', { ascending: true }).limit(1).maybeSingle();
    if (previousOrder.error) return { processed: false, message: 'Checkout fields unavailable' };
  }
  let customFieldValues = (Object.keys(existingTx?.custom_field_values ?? {}).length ? existingTx!.custom_field_values
    : previousOrder.data?.custom_field_values ?? checkoutFields.data?.custom_field_values ?? {}) as Record<string, string>;


  const issueRenewalLicense = async () => {
    const license = await issueLicense(supabase, {
      productId: ctx.productId,
      email: ctx.email,
      userId: ctx.userId,
      orderId: invoice.id!,
      locale: sub.metadata.locale === 'pl' ? 'pl' : 'en',
      customFieldValues,
    });
    if (license) {
      const locale = sub.metadata.locale === 'pl' ? 'pl' : 'en';
      const mailData = await purchaseEventMail(ctx.email, ctx.productId, invoice.id, undefined, locale, { allowPending: true });
      await mailDeliveryConsent(supabase, consentOrder(), extra => mailOrderLicenses(supabase, { email: ctx.email, userId: ctx.userId,
        locale, mailData: { ...mailData, ...extra } as Record<string, string>, licenses: [{ productId: ctx.productId, token: license.token }] }));
    }
    return Boolean(license);
  };

  const consentOrder = () => ({ id: insertedTx!.id, customer_email: ctx.email, delivery_consent: insertedTx?.delivery_consent });

  // Insert payment_transactions row (idempotent via UNIQUE on stripe_invoice_id).
  let insertedTx = existingTx;
  if (!insertedTx) {
    const decision = session?.metadata?.stripe_tax_id_used;
    const mismatch = invoice.billing_reason === 'subscription_create' && (decision === 'true' || decision === 'false')
      ? taxMismatch(session, session?.metadata?.country, decision === 'true' ? session?.metadata?.nip : undefined)
      : undefined;
    const { data: newTx, error: txError } = await supabase.from('payment_transactions').insert({
      ...(mismatch && { metadata: { tax_mismatch: mismatch } }),
      user_id: ctx.userId,
      product_id: ctx.productId,
      subscription_id: subscriptionRowId,
      stripe_invoice_id: invoice.id,
      // Subscription renewals don't have a Checkout Session; use the invoice id
      // directly (allowed by the extended session_id regex in subscriptions_mvp migration).
      session_id: invoice.id!,
      invoice_livemode: invoice.livemode,
      livemode: invoice.livemode,
      custom_field_values: customFieldValues,
      stripe_payment_intent_id: paymentIntentId,
      // payment_transactions.amount is stored in minor units to match one-time
      // payment rows. Stripe invoice.amount_paid is already in minor units.
      amount: invoice.amount_paid ?? 0,
      currency: (invoice.currency ?? 'usd').toUpperCase(),
      status: 'completed',
      fulfillment_pending: true,
      customer_email: ctx.email,
      // What the buyer ticked before the first payment; renewals keep no record of their own.
      ...(invoice.billing_reason === 'subscription_create' && checkoutFields.data?.delivery_consent
        ? { delivery_consent: checkoutFields.data.delivery_consent } : {}),
    }).select(invoiceColumns).single();
    insertedTx = newTx;
    if (txError) {
      if (txError.code !== '23505') return { processed: false, message: 'Payment transaction unavailable' };
      const { data: winner, error: winnerError } = await supabase.from('payment_transactions')
        .select(invoiceColumns).eq('stripe_invoice_id', invoice.id!).single();
      if (winnerError || !winner) return { processed: false, message: 'Invoice transaction unavailable' };
      insertedTx = winner;
    }
  }
  if (!insertedTx) return { processed: false, message: 'Invoice transaction unavailable' };
  if (Object.keys(insertedTx.custom_field_values ?? {}).length) customFieldValues = insertedTx.custom_field_values as Record<string, string>;
  if (insertedTx.fulfillment_pending === true && !Object.keys(insertedTx.custom_field_values ?? {}).length && Object.keys(customFieldValues).length) {
    const recovered = await supabase.from('payment_transactions').update({ custom_field_values: customFieldValues })
      .eq('id', insertedTx.id).eq('fulfillment_pending', true).eq('custom_field_values', JSON.stringify(insertedTx.custom_field_values ?? {}))
      .select('custom_field_values').maybeSingle();
    if (recovered.error) return { processed: false, message: 'Checkout fields unavailable' };
    const saved = recovered.data ? recovered : await supabase.from('payment_transactions').select('custom_field_values').eq('id', insertedTx.id).single();
    if (saved.error || !saved.data) return { processed: false, message: 'Checkout fields unavailable' };
    customFieldValues = saved.data.custom_field_values as Record<string, string>;
  }
  try {
    if (buyerSourceError) throw buyerSourceError;
    const intent = !session && paymentIntentId ? await stripe.paymentIntents.retrieve(paymentIntentId) : null;
    const buyerMetadata = { ...sub.metadata, ...invoice.metadata, ...session?.metadata, ...intent?.metadata };
    await backfillBuyerDetails(supabase, {
      sessionId: invoice.id!, metadata: buyerMetadata, customerDetails: session?.customer_details,
    });
    if (!sub.metadata.full_name && buyerMetadata.full_name) {
      await stripe.subscriptions.update(sub.id, {
        metadata: Object.fromEntries([
          'first_name', 'last_name', 'full_name', 'terms_accepted', 'needs_invoice', 'nip',
          'company_name', 'address', 'city', 'postal_code', 'country',
        ].filter(key => buyerMetadata[key] !== undefined).map(key => [key, buyerMetadata[key]])),
      });
    }
  } catch (error) {
    if (error instanceof BuyerSaveError) return { processed: false, message: error.message };
    console.error('[handleInvoicePaid] Buyer details unavailable:', error instanceof Error ? error.message : 'Unknown error');
  }
  if (insertedTx.fulfillment_pending !== true) return { processed: true, message: `Invoice already booked: ${invoice.id}` };

  // Grant or refresh access. user_product_access has UNIQUE (user_id, product_id)
  // (see core_schema.sql:164), so there is exactly one row per pair.
  // Skip for terminal-status subscriptions — a late invoice.paid arriving
  // after the subscription was canceled / expired must not restore access.
  // Two-source gate: sub.status from stripe.subscriptions.retrieve can lag
  // the live state (cache / out-of-order delivery). ctx.priorStatus is
  // the DB-side row read BEFORE upsertSubscriptionRow ran, so even if
  // Stripe API hands us stale 'active', the DB-known terminal state
  // still blocks the grant.
  // invoice.paid is in RETRIABLE_EVENTS; surface helper failures so a
  // transient DB error forces a Stripe redelivery instead of silent loss.
  // A cancellation handled meanwhile ends the entitlement; the revenue row is still booked below.
  if (!stripeSideTerminal && !dbSideTerminal && !await endedMeanwhile(supabase, subscriptionRowId, sub)) {
    const r = await upsertUserProductAccess(supabase, ctx.userId, ctx.productId, subscriptionRowId);
    if (!r.ok) {
      console.error('[handleInvoicePaid] access grant failed:', r.reason);
      return { processed: false, message: `Access grant failed: ${r.reason}` };
    }

    // Issue or refresh the license key for this billing period.
    // orderId = invoice.id — unique per period, so each renewal gets its own
    // token while the UNIQUE(order_id, product_id) constraint keeps it idempotent
    // on webhook retries. A thrown failure propagates so Stripe redelivers the event.
    const licenseMailed = await issueRenewalLicense();
    if (!licenseMailed) await mailDeliveryConsent(supabase, consentOrder());
    // A guest who closes the payment tab never reaches the confirmation page that sends the first
    // access link, so the first paid invoice schedules it (W336); a license mail carries its own link.
    if (!licenseMailed && invoice.billing_reason === 'subscription_create') {
      try {
        await scheduleGuestAccessMail(supabase, { email: ctx.email, productSlug: ctx.product.slug, locale: sub.metadata.locale === 'pl' ? 'pl' : 'en', order: invoice.id! });
      } catch (error) {
        return { processed: false, message: error instanceof Error ? error.message : 'Access mail schedule unavailable' };
      }
    }
  }

  // VAT order-level snapshot for this renewal invoice: net/tax/status on the tx row +
  // the invoice.paid webhook payload. Fail-safe — never blocks billing or access.
  const taxSnapshot = await captureAndPersistInvoiceTax({
    stripe,
    supabase,
    invoice,
    transactionId: insertedTx?.id,
  });

  const payload = buildInvoicePaidPayload({
    customer: customerSummary(ctx.userId, ctx.email),
    product: ctx.product,
    subscriptionId: sub.id,
    subscription: sub,
    invoice,
    order: { id: insertedTx.id, orderNumber: insertedTx.order_number },
    taxMismatch: (insertedTx.metadata as Record<string, unknown> | null)?.tax_mismatch,
    taxSnapshot,
  });
  await WebhookService.trigger('invoice.paid', payload, supabase, payload.product.id);
  if (checkoutFields.data) {
    const cleanup = await supabase.from('subscription_checkout_fields').delete().eq('reference', checkoutFields.data.reference).eq('product_id', ctx.productId);
    if (cleanup.error) return { processed: false, message: 'Checkout fields cleanup unavailable' };
  }
  const { error: fulfillmentError } = await supabase.from('payment_transactions')
    .update({ fulfillment_pending: false }).eq('id', insertedTx.id);
  if (fulfillmentError) return { processed: false, message: 'Invoice fulfillment state unavailable' };

  return {
    processed: true,
    message: `Invoice paid: ${invoice.id}`,
  };
}

// ---------------------------------------------------------------------------
// invoice.payment_failed + invoice.payment_action_required
// ---------------------------------------------------------------------------

export async function handleInvoicePaymentFailed(
  invoice: Stripe.Invoice,
  supabase: AdminClient,
  platformClient: PlatformClient,
  stripe: Stripe
): Promise<HandlerResult> {
  const subscriptionId = extractSubscriptionId(invoice);
  if (!subscriptionId) {
    return { processed: true, message: 'Skipped: invoice not tied to a subscription' };
  }

  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  if (await neverStartedGuestSubscription(sub, supabase, platformClient, stripe)) return neverStarted(sub);
  let email = customerEmailFromInvoiceOrSub(invoice, sub);
  if (!email) {
    const customer = await stripe.customers.retrieve(
      typeof invoice.customer === 'string' ? invoice.customer : invoice.customer!.id
    );
    if (customer.deleted) return { processed: false, message: 'Customer is deleted' };
    email = customer.email ?? null;
  }
  if (!email) return { processed: false, message: 'No email on invoice' };

  const ctxResult = await resolveSubscriptionContext(supabase, platformClient, sub, email);
  if (!ctxResult.ok) return { processed: false, message: ctxResult.reason };
  const ctx = ctxResult.ctx;

  const subscriptionRowId = await upsertSubscriptionRow(supabase, ctx, sub);
  if (subscriptionRowId && !await applyUnpaidGrace(supabase, stripe, sub, subscriptionRowId)) {
    return { processed: false, message: 'Payment grace unavailable' };
  }

  const payload = buildInvoicePaymentFailedPayload({
    customer: customerSummary(ctx.userId, ctx.email),
    product: ctx.product,
    subscriptionId: sub.id,
    subscriptionStatus: sub.status,
    invoice,
  });
  await WebhookService.trigger('invoice.payment_failed', payload, supabase, payload.product.id);

  return { processed: true, message: `Invoice payment failed: ${invoice.id}` };
}

// ---------------------------------------------------------------------------
// utils
// ---------------------------------------------------------------------------

export async function resolveInvoicePaymentIntentId(invoice: Stripe.Invoice, stripe: Stripe): Promise<string | null> {
  const legacy = (invoice as unknown as { payment_intent?: string | { id: string } | null }).payment_intent;
  if (typeof legacy === 'string') return legacy;
  if (legacy) return legacy.id;

  let payments = invoice.payments;
  if (!payments) {
    const expanded = await stripe.invoices.retrieve(invoice.id!, { expand: ['payments'] });
    payments = expanded.payments;
  }
  const payment = payments?.data.find(item => item.status === 'paid' && item.payment.type === 'payment_intent');
  const paymentIntent = payment?.payment.payment_intent;
  return typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id ?? null;
}

export function extractSubscriptionId(invoice: Stripe.Invoice): string | null {
  const fromParent = invoice.parent?.subscription_details?.subscription;
  if (typeof fromParent === 'string') return fromParent;
  if (fromParent && typeof fromParent === 'object') return fromParent.id;

  const fromTopLevel = (invoice as unknown as { subscription?: string | { id: string } | null })
    .subscription;
  if (typeof fromTopLevel === 'string') return fromTopLevel;
  if (fromTopLevel && typeof fromTopLevel === 'object') return fromTopLevel.id;

  const lineIds = new Set((invoice.lines?.data ?? []).flatMap(line => {
    const candidate = line.parent?.subscription_item_details?.subscription
      ?? (line as unknown as { subscription?: string | { id: string } | null }).subscription;
    const id = typeof candidate === 'string' ? candidate : candidate?.id;
    return id ? [id] : [];
  }));
  return lineIds.size === 1 ? [...lineIds][0] : null;
}

const isUnpaid = (sub: Stripe.Subscription) => sub.status === 'past_due' || sub.status === 'paused';

/**
 * An unpaid renewal keeps access for the product's grace days, counted from the last paid period.
 * Stripe's live state decides: an older event must not cut a subscription paid meanwhile.
 */
async function applyUnpaidGrace(supabase: AdminClient, stripe: Stripe, sub: Stripe.Subscription, rowId: string): Promise<boolean> {
  if (!isUnpaid(sub)) return true;
  // Stripe moves the current period forward at the renewal attempt, so paid invoices tell what was paid.
  const invoices = await stripe.invoices.list({ subscription: sub.id, status: 'paid', limit: 10 });
  const paidEnds = invoices.data.flatMap(invoice => getPaidInvoicePeriod(invoice, sub.id)?.end ?? []);
  const paidUntil = paidEnds.length ? new Date(Math.max(...paidEnds) * 1000).toISOString() : periodStart(sub);
  if (!paidUntil) return true;
  const { error } = await supabase.rpc('apply_subscription_payment_grace', { p_subscription_id: rowId, p_paid_until: paidUntil });
  if (error) console.error('[applyUnpaidGrace] error:', error);
  return !error;
}

/** Resolve a cancellation deadline only from an invoice whose payment is confirmed. */
export async function resolvePaidSubscriptionEnd(sub: Stripe.Subscription, stripe: Stripe): Promise<number | null> {
  return (await resolvePaidSubscriptionPeriod(sub, stripe))?.end ?? null;
}

async function resolvePaidSubscriptionPeriod(sub: Stripe.Subscription, stripe: Stripe): Promise<{ invoiceId: string; end: number } | null> {
  if ((!sub.cancel_at_period_end && sub.status !== 'canceled') || !sub.latest_invoice) return null;
  const invoices = await stripe.invoices.list({ subscription: sub.id, status: 'paid', limit: 10 });
  for (const invoice of invoices.data) {
    const period = getPaidInvoicePeriod(invoice, sub.id);
    if (period && invoice.id) return { invoiceId: invoice.id, end: period.end };
  }
  return null;
}
