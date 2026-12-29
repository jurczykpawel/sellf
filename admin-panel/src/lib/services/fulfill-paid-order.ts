/**
 * Recoverable fulfillment for a reconciled paid order.
 * @see src/lib/services/webhook-service.ts
 * @see supabase/migrations/20261002000000_payment_order_reconciliation.sql
 */
import { revalidateTag } from 'next/cache';
import { readOrderDetails } from '@/lib/checkout-modules/order-details';
import { EU_COUNTRY_CODES } from '@/lib/checkout/eu-countries';
import { toEuVatValue } from '@/lib/stripe/buyer-tax-identity';
import { purchaseEventMail } from '@/lib/events/mail';
import { handleChargeDispute } from '@/app/api/webhooks/stripe/dispute-handlers';
import { recordedHeldPaymentDisputes } from '@/lib/stripe/payment-reconciliation';
import { issuedInvoice, issueInvoiceForTransaction } from '@/lib/invoicing/service';
import { snapshotFromRows } from '@/lib/orders/local-tax';
import { mailOrderLicenses } from '@/lib/license-keys/license-mail';
import { mailDeliveryConsent } from '@/lib/orders/delivery-consent-mail';
import { scheduleGuestAccessMail } from '@/lib/auth/magic-link/retry';
import { issueLicensesForOrder, resolveComponentProductIds } from '@/lib/services/bundle-order';
import { buildPurchaseWebhookPayload } from '@/lib/services/webhook-payload';
import { captureAndPersistOrderTax } from '@/lib/services/tax-snapshot';
import { trackServerSideConversion, generatePurchaseEventId } from '@/lib/tracking';
import type { ServerTrackingData } from '@/lib/tracking/server';
import { WebhookService } from '@/lib/services/webhook-service';
import { getPublicBaseUrl } from '@/lib/utils/canonical-url';
import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';

import { fromMinorUnits } from '@/lib/currency/minor-units';
import { PURCHASE_ATTRIBUTION_COLUMNS, toPurchaseAttributionView, toWebhookAttribution } from '@/lib/attribution/report';
/** Stripe holds the buyer's redirect up to 10 s for checkout.session.completed; this leaves 2 s for the rest. */
const CLAIM_WAIT_MS = 8_000;
const CLAIM_POLL_MS = 250;
type OrderClient = SupabaseClient<any, any, any>;

type PaymentProvider = { kind: 'stripe'; stripe: Stripe; sessionId: string; paymentIntentId?: string | null }
  | { kind: 'offline' }
  /** A zero event order (provider 'free'): no payment, tax from its own lines. */
  | { kind: 'free' };
interface FulfillmentInput {
  supabase: OrderClient;
  source?: 'stripe_webhook';
  transactionId?: string;
  productId: string;
  customerEmail: string;
  amount: number;
  currency: string;
  metadata?: Record<string, string | undefined> | null;
  checkoutSession?: Stripe.Checkout.Session | null;
  isGuest?: boolean;
  couponId?: string | null;
}
type StripeFulfillmentInput = FulfillmentInput & { stripe: Stripe; sessionId: string; paymentIntentId?: string | null };
type ProviderFulfillmentInput = FulfillmentInput & { provider: PaymentProvider };

export async function fulfillStripeOrder(args: StripeFulfillmentInput): Promise<void> {
  const { stripe, sessionId, paymentIntentId, ...order } = args;
  return fulfillPaidOrder({ ...order, provider: { kind: 'stripe', stripe, sessionId, paymentIntentId } });
}

export async function fulfillPaidOrder(args: ProviderFulfillmentInput | StripeFulfillmentInput): Promise<void> {
  const provider: PaymentProvider = 'provider' in args ? args.provider
    : { kind: 'stripe', stripe: args.stripe, sessionId: args.sessionId, paymentIntentId: args.paymentIntentId };
  if (provider.kind !== 'stripe' && !args.transactionId) throw new Error('Order transaction required');
  const { tx, claim } = await claimOrder(args, provider);
  if (!claim) return;
  try {
    await deliverClaimedOrder(args, provider, tx, claim);
  } catch (error) {
    const { error: releaseError } = await args.supabase.from('payment_transactions').update({ fulfillment_claimed_at: null })
      .eq('id', tx.id).eq('fulfillment_claimed_at', claim);
    if (releaseError) console.error('[fulfillPaidOrder] Claim release failed:', releaseError.code);
    throw error;
  }
}

/** Waits for an attempt in progress; without a claim another attempt has closed the order. */
async function claimOrder(args: FulfillmentInput, provider: PaymentProvider) {
  for (const deadline = Date.now() + CLAIM_WAIT_MS; ;) {
    const tx = await readOrder(args, provider);
    if (tx.fulfillment_pending !== true) return { tx, claim: null };
    const { data: claim, error } = await args.supabase.rpc('claim_order_fulfillment', { p_id: tx.id });
    if (!error) return { tx, claim };
    if (error.code !== '55P03' || Date.now() + CLAIM_POLL_MS > deadline) throw new Error('Order fulfillment unavailable');
    await new Promise(resolve => setTimeout(resolve, CLAIM_POLL_MS));
  }
}

async function readOrder(args: FulfillmentInput, provider: PaymentProvider) {
  let query = args.supabase.from('payment_transactions').select('id, sales_mode, session_id, user_id, customer_email, metadata, custom_field_values, order_details, fulfillment_pending, order_number, stripe_payment_intent_id, delivery_consent, settled_via, base_currency, base_amount, fx_rate, fx_rate_mid, fx_margin_bps, fx_source, fx_rate_at');
  query = args.transactionId ? query.eq('id', args.transactionId) : query.eq('session_id', provider.kind === 'stripe' ? provider.sessionId : null);
  const { data: tx, error } = await query.single();
  if (error || !tx) throw new Error('Order transaction unavailable');
  return tx;
}

function taxMismatch(session: Stripe.Checkout.Session | null | undefined, details: unknown) {
  const paid = session?.customer_details;
  if (!session?.automatic_tax?.enabled || session.ui_mode !== 'elements' || !paid) return;
  const buyer = readOrderDetails(details).buyer;
  const country = buyer?.country?.trim().toUpperCase();
  const paidCountry = paid.address?.country?.trim().toUpperCase();
  const differentCountry = country && paidCountry && country !== paidCountry;
  const allowed = buyer?.stripe_tax_id_used ?? (buyer?.tax_id_vies !== 'invalid' && buyer?.source !== 'stripe_metadata');
  const expected = allowed && country && EU_COUNTRY_CODES.has(country) && buyer?.nip
    ? toEuVatValue(country, buyer.nip) : null;
  const ids = paid.tax_ids ?? [];
  const actual = ids[0]?.value ? toEuVatValue(paidCountry || country || '', ids[0].value) : null;
  const differentId = ids.length > 1 || expected !== actual;
  if (differentId) return differentCountry ? 'both' : 'tax_id';
  if (differentCountry) return 'country';
}

async function deliverClaimedOrder(args: FulfillmentInput, provider: PaymentProvider, tx: Awaited<ReturnType<typeof readOrder>>, claim: string) {
  const { data: items, error: itemsError } = await args.supabase.from('payment_line_items').select('product_id,item_type,discounted_total,currency,vat_rate,tax_behavior,vat_exempt,net_amount,tax_amount,session_id,tier_id,session_label,session_starts_at,tier_label').eq('transaction_id', tx.id);
  if (itemsError) throw new Error('Order items unavailable');
  const bumpProductIds: string[] = (items ?? []).filter((item: { item_type: string }) => item.item_type === 'order_bump').map((item: { product_id: string }) => item.product_id);
  const componentProductIds = await resolveComponentProductIds(args.supabase, args.productId);
  const productIds = new Set([args.productId, ...componentProductIds, ...bumpProductIds]);
  for (const bumpId of bumpProductIds) {
    for (const component of await resolveComponentProductIds(args.supabase, bumpId)) productIds.add(component);
  }
  const customFieldValues = (tx.custom_field_values ?? {}) as Record<string, string>;
  const mismatch = tx.sales_mode !== 'managed' && taxMismatch(args.checkoutSession, tx.order_details);
  const metadata = { ...(tx.metadata ?? {}), ...(args.metadata ?? {}), ...(mismatch && { tax_mismatch: mismatch }) };
  const { error: metadataError } = await args.supabase.from('payment_transactions').update({ metadata }).eq('id', tx.id);
  if (metadataError) throw new Error('Order metadata unavailable');
  const orderKey = provider.kind !== 'stripe' ? tx.id : provider.paymentIntentId || tx.session_id;
  const captureTax = () => provider.kind !== 'stripe' ? snapshotFromRows(items ?? []) : captureAndPersistOrderTax({
    managed: tx.sales_mode === 'managed', stripe: provider.stripe, supabase: args.supabase, transactionId: tx.id,
    sessionId: tx.session_id, paymentIntentId: provider.paymentIntentId ?? null,
  });
  // Early dispute notifications need Link's tax and presentment fields before license issuance.
  const managedTax = tx.sales_mode === 'managed' ? await captureTax() : undefined;
  if (provider.kind === 'stripe' && provider.paymentIntentId) {
    await reconcileEarlyDisputes(provider.stripe, args.supabase, provider.paymentIntentId);
  }
  const licenses = await issueLicensesForOrder(args.supabase, {
    productIds: [...productIds], email: tx.customer_email || args.customerEmail,
    userId: tx.user_id, orderId: orderKey, customFieldValues,
  });
  const consentOrder = { id: tx.id, customer_email: tx.customer_email || args.customerEmail, metadata, delivery_consent: tx.delivery_consent };
  // Before the access link below: the confirmation is that link's mail when it goes out.
  if (!licenses.length) await mailDeliveryConsent(args.supabase, consentOrder);
  if (provider.kind === 'stripe' && !licenses.length) {
    // A guest who closes the payment tab never reaches the confirmation page that sends the first
    // access link, so the paid order schedules it (W336); a license mail carries its own link. Before
    // the outbound webhooks: a failure here leaves the order pending, so purchase.completed and the
    // invoice wait until Stripe redelivers the payment (or verify-payment retries it); the order key
    // keeps that retry from scheduling a second link.
    const { data: product, error: productError } = await args.supabase.from('products').select('slug').eq('id', args.productId).single();
    if (productError || !product) throw new Error('Order product unavailable');
    await scheduleGuestAccessMail(args.supabase, { email: tx.customer_email || args.customerEmail, productSlug: product.slug,
      locale: metadata.locale === 'pl' ? 'pl' : 'en', order: orderKey });
  }
  const taxSnapshot = tx.sales_mode === 'managed' ? managedTax : await captureTax();
  const payload = await buildPurchaseWebhookPayload({
    salesMode: tx.sales_mode, exchange: tx, eventLines: items ?? [], supabaseClient: args.supabase, customerEmail: tx.customer_email || args.customerEmail,
    userId: tx.user_id, productId: args.productId, bumpProductIds,
    componentProductIds, metadata, stripeCustomerDetails: args.checkoutSession?.customer_details,
    amount: args.amount, currency: args.currency, sessionId: provider.kind === 'stripe' ? tx.session_id : undefined,
    // A transfer order paid online carries the payment intent it was settled with (W147-10).
    paymentIntentId: provider.kind === 'stripe' ? provider.paymentIntentId ?? null : tx.stripe_payment_intent_id ?? null, taxSnapshot, couponId: args.couponId ?? null,
    isGuest: args.isGuest, customFieldValues, orderDetails: tx.order_details, source: args.source,
  });
  if (mismatch) payload.order.taxMismatch = mismatch;
  payload.order.orderId = tx.id;
  payload.order.orderNumber = tx.order_number;
  payload.order.settledVia = tx.settled_via ?? (provider.kind === 'offline' ? 'bank_transfer' : provider.kind);
  if (licenses.length) payload.licenses = licenses;
  payload.order.deliveryConsent = tx.delivery_consent ?? null;
  let orderConsent: string | null = null;
  try {
    // Purchase source is informative: a lookup failure never blocks fulfilment.
    const { data: attributionRow } = await args.supabase.from('purchase_attribution')
      .select(PURCHASE_ATTRIBUTION_COLUMNS).eq('transaction_id', tx.id).maybeSingle();
    orderConsent = (attributionRow as { consent?: string } | null)?.consent ?? null;
    if (attributionRow) payload.attribution = toWebhookAttribution(toPurchaseAttributionView(attributionRow as unknown as Parameters<typeof toPurchaseAttributionView>[0]));
  } catch (error) {
    console.error('[fulfillPaidOrder] Attribution unavailable:', error instanceof Error ? error.message : 'Unknown error');
  }
  const invoice = await issuedInvoice(tx.id, args.supabase).catch(() => null);
  if (invoice) payload.invoice = { ...payload.invoice, ...invoice };
  await WebhookService.trigger('purchase.completed', payload, args.supabase, [...productIds]);
  if (licenses.length) {
    const locale = metadata.locale === 'pl' || metadata.locale === 'en' ? metadata.locale : undefined;
    const mailData = { ...await purchaseEventMail(tx.customer_email || args.customerEmail, args.productId, undefined, undefined, locale ?? 'en', { allowPending: true, transactionId: tx.id }), ...(provider.kind === 'offline' ? { payment_received: 'true' } : {}) };
    await mailDeliveryConsent(args.supabase, consentOrder, extra => mailOrderLicenses(args.supabase, { email: tx.customer_email || args.customerEmail, userId: tx.user_id, licenses, mailData: { ...mailData, ...extra } as Record<string, string>, ...(locale ? { locale } : {}) }));
  }
  await issueInvoiceForTransaction(tx.id, { client: args.supabase });
  const { error: savedError } = await args.supabase.from('payment_transactions').update({
    fulfillment_pending: false, fulfillment_claimed_at: null,
  }).eq('id', tx.id).eq('fulfillment_claimed_at', claim).select('id').single();
  if (savedError) throw new Error('Order fulfillment state unavailable');
  const slug = 'slug' in payload.product ? payload.product.slug : null;
  const conversion = provider.kind === 'free' ? null : serverPurchaseConversion({
    kind: provider.kind, txId: tx.id, sessionId: tx.session_id, consent: orderConsent,
    productId: args.productId, productName: 'name' in payload.product ? payload.product.name : 'Unknown Product',
    slug: typeof slug === 'string' ? slug : null, amount: args.amount, currency: args.currency,
    email: tx.customer_email || args.customerEmail, baseUrl: getPublicBaseUrl(),
  });
  if (conversion) await trackServerSideConversion(conversion).catch(error => console.error('[fulfillPaidOrder] Purchase tracking error:', error));
  if (provider.kind === 'stripe' && args.source === 'stripe_webhook') {
    if (typeof slug === 'string') {
      revalidateTag('recent-supporters', { expire: 0 });
      revalidateTag(`product:${slug}`, { expire: 0 });
    }
  }
}

/**
 * The attempt that closes the order sends Purchase with the saved marketing consent
 * and the thank-you page's event ID so Meta can deduplicate browser and server events.
 */
export function serverPurchaseConversion(input: {
  kind: 'stripe' | 'offline'; txId: string; sessionId: string | null; consent: string | null;
  productId: string; productName: string; slug: string | null; amount: number; currency: string; email: string; baseUrl: string;
}): ServerTrackingData | null {
  if (input.kind === 'stripe' && !input.sessionId) return null;
  const ref = input.kind === 'stripe' ? input.sessionId! : input.txId;
  const value = fromMinorUnits(input.amount, input.currency);
  return {
    eventName: 'Purchase', eventId: generatePurchaseEventId(ref),
    eventSourceUrl: input.slug ? `${input.baseUrl}/p/${input.slug}` : input.baseUrl,
    value, currency: input.currency.toUpperCase(),
    items: [{ item_id: input.productId, item_name: input.productName, price: value, quantity: 1 }],
    orderId: ref, userEmail: input.email, hasConsent: input.consent === 'marketing',
  };
}

/**
 * Applies disputes opened before this order existed and notifies integrations (dispute.created / dispute.closed):
 * - a dispute recorded on a payment held for the administrator (acknowledged, never redelivered) is already applied
 *   by the completion RPC in the same transaction as the order (SQL `_apply_held_payment_disputes`), so access and
 *   licenses are consistent before this runs; here it is only notified, also when Stripe's list misses it;
 * - a dispute on a payment not stored yet was answered "awaiting storage" (500), so Stripe redelivers it; applying it
 *   here only makes it take effect sooner.
 * A failure is logged and never keeps the order pending: the order's dispute state does not depend on it.
 */
export async function reconcileEarlyDisputes(stripe: Stripe, supabase: OrderClient, paymentIntentId: string): Promise<void> {
  try {
    const recorded = await recordedHeldPaymentDisputes(supabase as never, paymentIntentId);
    const disputes = await stripe.disputes.list({ payment_intent: paymentIntentId, limit: 10 });
    const listed = new Set(disputes.data.map(dispute => dispute.id));
    const missing = await Promise.all(recorded.filter(id => !listed.has(id)).map(id => stripe.disputes.retrieve(id)));
    for (const dispute of [...disputes.data, ...missing]) {
      const result = await handleChargeDispute(dispute, supabase as never, stripe, false, undefined, 'fulfillment');
      if (!result.processed) console.error('[fulfillPaidOrder] Early dispute deferred:', dispute.id, result.message);
    }
  } catch (error) {
    console.error('[fulfillPaidOrder] Early dispute reconciliation deferred:', error instanceof Error ? error.message : 'Unknown error');
  }
}
