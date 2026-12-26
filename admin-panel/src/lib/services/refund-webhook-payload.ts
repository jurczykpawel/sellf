import { webhookSalesFields, type WebhookSalesFields } from '@/lib/payments/sales-fields';
import { orderCustomerLocale } from '@/lib/webhooks/customer-locale';
import type { SupabaseClient } from '@supabase/supabase-js';
import { WebhookService } from '@/lib/services/webhook-service';
import { providerKind } from '@/lib/payments/providers';
import type { RefundMethod } from '@/lib/refunds/payment-status';

type AnySupabaseClient = SupabaseClient<any, any, any>;

export interface RefundProductSummary {
  id: string;
  name: string;
  slug: string;
  price: number;
  currency: string;
  icon: string | null;
}

export interface RefundCustomerSummary {
  locale: 'pl' | 'en';
  email: string;
  userId: string | null;
}

export interface RefundIssuedPayload {
  customer: RefundCustomerSummary;
  /** `id` is null when the product was permanently deleted; `name` is then the purchase-time name. */
  product: RefundProductSummary | { id: string } | { id: null; name: string | null };
  payment: WebhookSalesFields & {
    id: string;
    orderNumber?: number | null;
    amount: number;
    currency: string;
    /** Stripe Checkout session; null for a subscription invoice (see stripeInvoiceId). */
    sessionId: string | null;
    paymentIntentId: string | null;
    /** Present for a subscription payment: the paid Stripe invoice. */
    stripeInvoiceId?: string;
    statusBefore: string;
    statusAfter: string;
  };
  /** Present for a subscription payment, shaped like the dispute events' subscription block. */
  subscription?: {
    id: string;
    stripeSubscriptionId: string | null;
    stripeCustomerId: string | null;
  };
  refund: {
    /** How the money went back: a Stripe refund, a bank transfer the seller sent and confirmed, or a refund the
     * seller made outside Sellf for an order paid there (history import). */
    method: RefundMethod;
    stripeRefundId: string | null;
    /** Sellf identity of a bank transfer refund (stripeRefundId is then null). */
    transferRefundId?: string;
    previousStatus?: string | null;
    statusVersion?: number;
    amount: number;
    currency: string;
    reason: string | null;
    status: string | null;
    isFullRefund: boolean;
    totalRefunded: number;
    refundedAt: string;
    initiatedByAdminId?: string | null;
    refundRequestId?: string | null;
    source: 'admin' | 'api' | 'refund_request' | 'duplicate_payment' | 'stripe_webhook';
    /**
     * VAT breakdown of the refunded amount, for issuing a credit note (faktura
     * korygująca). MINOR units; net + tax sum to `amount`. vatRate is the order's
     * effective rate (blended for mixed-rate orders). Present only when the original
     * order has a tax snapshot (omitted for pre-feature / unavailable orders).
     */
    net?: number;
    tax?: number;
    vatRate?: number | null;
    /**
     * Exemption status of the ORIGINAL order, for the credit note (faktura korygująca):
     * `vatExempt: true` marks a "zwolniony / zw." sale — distinct from a 0% rate, so the
     * credit note can show "zw." rather than 0% VAT. `taxabilityReason` carries Stripe's reason
     * under stripe_tax (`reverse_charge`, `customer_exempt`, …). Sourced from the order's main
     * line; omitted when not exempt / no reason recorded.
     */
    vatExempt?: boolean;
    taxabilityReason?: string | null;
  };
}

export interface RefundTransactionSummary {
  id: string;
  user_id: string | null;
  product_id: string | null;
  product_name?: string | null;
  session_id: string | null;
  stripe_payment_intent_id: string | null;
  amount: number;
  currency: string;
  status: string;
  customer_email: string | null;
}

export interface BuildRefundIssuedPayloadInput {
  customer: RefundCustomerSummary;
  product: RefundIssuedPayload['product'];
  payment: RefundIssuedPayload['payment'];
  subscription?: RefundIssuedPayload['subscription'];
  refund: RefundIssuedPayload['refund'];
}

/**
 * PURE: VAT breakdown of a refund delta for a credit note (faktura korygująca).
 *
 * Tax for THIS refund = cumulative tax up to totalRefunded minus the tax already credited
 * up to previousRefundedAmount — i.e. the incremental VAT of this delta, proportional to
 * the gross charge. This stays correct across a SEQUENCE of partial refunds: the credited
 * tax across all credit notes sums to round(totalRefunded × taxTotal/amount), which equals
 * taxTotal exactly once the order is fully refunded (totalRefunded == amount). A single
 * full or single partial refund is therefore also exact.
 *
 * Returns null when the order has no tax snapshot (net/tax null) — never fabricate. All
 * MINOR units; net + tax == refundAmount. For a MIXED-RATE order the proportional split
 * is a (blended-rate) approximation — exact for single-rate orders and full refunds.
 * `orderVatRate` is the single rate recorded on the order lines; when given it is reported
 * as-is, because tax/net of rounded minor amounts drifts (916/3984 reads 22.99, not 23).
 */
export function computeRefundTax(params: {
  refundAmount: number;
  previousRefundedAmount: number;
  totalRefunded: number;
  amount: number | null;
  netTotal: number | null;
  taxTotal: number | null;
  orderVatRate?: number | null;
}): { net: number; tax: number; vatRate: number | null } | null {
  const { refundAmount, previousRefundedAmount, totalRefunded, amount, netTotal, taxTotal, orderVatRate } = params;
  if (netTotal === null || taxTotal === null) return null;
  if (!amount || amount <= 0) return null;
  const cumulativeTax = Math.round((totalRefunded * taxTotal) / amount);
  const priorTax = Math.round((previousRefundedAmount * taxTotal) / amount);
  const tax = refundAmount === 0 ? 0 : cumulativeTax - priorTax;
  const net = refundAmount - tax;
  // Effective rate from the TRUE net = gross(amount) - taxTotal. NOT netTotal: the stored
  // net_total is GROSS for legacy brutto orders captured before the inclusive-net fix, so
  // deriving from amount - taxTotal is robust (e.g. 2300/(12300-2300) = 23%, not 18.7%).
  const trueNet = amount - taxTotal;
  const vatRate = orderVatRate != null ? orderVatRate
    : taxTotal === 0 ? 0 : trueNet > 0 ? simplestRateFor(taxTotal, trueNet) : null;
  return { net, tax, vatRate };
}

/**
 * The rate (percent) with the fewest decimals that the rounded minor amounts allow: tax and
 * net are each rounded to one minor unit, so tax/net only bounds the rate. 916/3984 = 22.99%
 * lies within [22.976%, 23.008%], which contains 23. Used when the order lines carry no rate
 * (subscription invoices have no line rows).
 */
function simplestRateFor(tax: number, net: number): number {
  const low = ((tax - 0.5) / (net + 0.5)) * 100;
  const high = ((tax + 0.5) / Math.max(net - 0.5, 0.5)) * 100;
  for (const scale of [1, 10, 100]) {
    const candidate = Math.ceil(low * scale - 1e-9) / scale;
    if (candidate <= high + 1e-9) return Math.round(candidate * 100) / 100;
  }
  return Math.round((tax / net) * 10000) / 100;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SELLF_INITIATED_SOURCES = new Set(['admin', 'api']);

/** Source Sellf writes on the automatic refund of a duplicate payment for an order already paid or cancelled (quick pay). */
export const DUPLICATE_PAYMENT_REFUND_SOURCE = 'duplicate_payment';

/** Metadata Sellf writes on every refund it creates, so a Stripe webhook that wins the race reports the real initiator. */
export function refundInitiatorMetadata(source: 'admin' | 'api', adminId: string): Record<string, string> {
  return { sellf_refund_source: source, refunded_by: adminId };
}

/**
 * Who started a refund, read from the metadata Sellf put on it. A refund created in the Stripe
 * Dashboard has none and stays `stripe_webhook`.
 */
export function refundInitiatorFromStripe(refund: { metadata?: Record<string, string> | null }): {
  source: RefundIssuedPayload['refund']['source'];
  initiatedByAdminId?: string;
  refundRequestId?: string;
} {
  const metadata = refund.metadata ?? {};
  const adminId = UUID_RE.test(metadata.refunded_by ?? '') ? metadata.refunded_by : undefined;
  if (UUID_RE.test(metadata.refund_request_id ?? '')) {
    return { source: 'refund_request', ...(adminId && { initiatedByAdminId: adminId }), refundRequestId: metadata.refund_request_id };
  }
  const source = metadata.sellf_refund_source;
  if (source && SELLF_INITIATED_SOURCES.has(source)) {
    return { source: source as 'admin' | 'api', ...(adminId && { initiatedByAdminId: adminId }) };
  }
  if (source === DUPLICATE_PAYMENT_REFUND_SOURCE) return { source: DUPLICATE_PAYMENT_REFUND_SOURCE };
  return { source: 'stripe_webhook' };
}

export function buildRefundIssuedPayload(input: BuildRefundIssuedPayloadInput): RefundIssuedPayload {
  return {
    customer: input.customer,
    product: input.product,
    payment: input.payment,
    ...(input.subscription && { subscription: input.subscription }),
    refund: input.refund,
  };
}

async function fetchProductSummary(
  supabaseClient: AnySupabaseClient,
  productId: string | null,
  purchasedName: string | null,
): Promise<RefundIssuedPayload['product']> {
  if (!productId) return { id: null, name: purchasedName };
  const { data } = await supabaseClient
    .from('products')
    .select('id, name, slug, price, currency, icon')
    .eq('id', productId)
    .maybeSingle();

  if (!data) return { id: productId };

  return {
    id: data.id,
    name: data.name,
    slug: data.slug,
    price: data.price,
    currency: data.currency,
    icon: data.icon,
  };
}

export async function buildRefundIssuedPayloadFromTransaction(input: {
  supabaseClient: AnySupabaseClient;
  transaction: RefundTransactionSummary;
  stripeRefundId: string | null;
  refundAmount: number;
  refundCurrency?: string | null;
  refundReason?: string | null;
  refundStatus?: string | null;
  initialRefundStatus?: string | null;
  previousRefundedAmount: number;
  totalRefunded: number;
  isFullRefund: boolean;
  statusBefore: string;
  statusAfter: string;
  refundedAt: string;
  initiatedByAdminId?: string | null;
  refundRequestId?: string | null;
  source: RefundIssuedPayload['refund']['source'];
  transferRefundId?: string;
}): Promise<RefundIssuedPayload> {
  const currency = (input.refundCurrency || input.transaction.currency || '').toUpperCase();

  // VAT breakdown of the refund for credit notes — derived from the order's tax snapshot
  // (recorded at purchase), plus the purchase-time product name. One fetch here keeps all
  // refund callers unchanged.
  const { data: txTax, error: orderError } = await input.supabaseClient
    .from('payment_transactions')
    .select('net_total, tax_total, order_number, sales_mode, tax_liability, presentment_amount, presentment_currency, product_name, subscription_id, stripe_invoice_id, payment_provider, base_currency, base_amount, fx_rate, fx_rate_mid, fx_margin_bps, fx_source, fx_rate_at')
    .eq('id', input.transaction.id)
    .maybeSingle();
  if (orderError) throw new Error('Refunded order unavailable');
  const product = await fetchProductSummary(input.supabaseClient, input.transaction.product_id,
    input.transaction.product_name ?? txTax?.product_name ?? null);
  // Order lines: exemption of the main line, and the VAT rate when every taxed line shares one.
  const { data: lines } = await input.supabaseClient
    .from('payment_line_items')
    .select('item_type, vat_exempt, taxability_reason, vat_rate')
    .eq('transaction_id', input.transaction.id);
  const lineRows = (lines ?? []) as Array<{ item_type: string; vat_exempt: boolean | null; taxability_reason: string | null; vat_rate: number | string | null }>;
  const mainLine = lineRows.find((line) => line.item_type === 'main_product') ?? null;
  const lineRates = [...new Set(lineRows.map((line) => line.vat_rate).filter((rate) => rate != null).map(Number))];
  const orderVatRate = lineRates.length === 1 && lineRows.every((line) => line.vat_rate != null) ? lineRates[0] : null;
  const refundTax = input.refundStatus === 'failed' || input.refundStatus === 'canceled' ? null : computeRefundTax({
    refundAmount: input.refundAmount,
    previousRefundedAmount: Math.max(input.totalRefunded - input.refundAmount, 0),
    totalRefunded: input.totalRefunded,
    amount: input.transaction.amount,
    netTotal: txTax?.net_total ?? null,
    taxTotal: txTax?.tax_total ?? null,
    orderVatRate,
  });

  // A subscription payment names its subscription; its session_id holds the invoice (in_…).
  const subscriptionRowId: string | null = txTax?.subscription_id ?? null;
  const invoiceId: string | null = txTax?.stripe_invoice_id
    ?? (input.transaction.session_id?.startsWith('in_') ? input.transaction.session_id : null);
  const { data: subscriptionRow } = subscriptionRowId
    ? await input.supabaseClient.from('subscriptions')
      .select('stripe_subscription_id, stripe_customer_id').eq('id', subscriptionRowId).maybeSingle()
    : { data: null };

  return buildRefundIssuedPayload({
    customer: {
      locale: await orderCustomerLocale(input.supabaseClient, input.transaction.id),
      email: input.transaction.customer_email || '',
      userId: input.transaction.user_id,
    },
    product,
    payment: {
      id: input.transaction.id,
      ...webhookSalesFields(txTax ?? {}),
      orderNumber: txTax?.order_number ?? null,
      amount: input.transaction.amount,
      currency: input.transaction.currency,
      sessionId: input.transaction.session_id?.startsWith('in_') ? null : input.transaction.session_id,
      paymentIntentId: input.transaction.stripe_payment_intent_id,
      ...(invoiceId && { stripeInvoiceId: invoiceId }),
      statusBefore: input.statusBefore,
      statusAfter: input.statusAfter,
    },
    ...(subscriptionRowId && {
      subscription: {
        id: subscriptionRowId,
        stripeSubscriptionId: subscriptionRow?.stripe_subscription_id ?? null,
        stripeCustomerId: subscriptionRow?.stripe_customer_id ?? null,
      },
    }),
    refund: {
      method: input.transferRefundId ? (providerKind(txTax?.payment_provider) === 'external' ? 'external' : 'bank_transfer') : 'stripe',
      stripeRefundId: input.stripeRefundId,
      ...(input.transferRefundId && { transferRefundId: input.transferRefundId }),
      amount: input.refundAmount,
      currency,
      reason: input.refundReason || null,
      status: input.refundStatus || null,
      isFullRefund: input.isFullRefund,
      totalRefunded: input.totalRefunded,
      refundedAt: input.refundedAt,
      ...(input.initiatedByAdminId !== undefined && { initiatedByAdminId: input.initiatedByAdminId }),
      ...(input.refundRequestId !== undefined && { refundRequestId: input.refundRequestId }),
      source: input.source,
      ...(refundTax && { net: refundTax.net, tax: refundTax.tax, vatRate: refundTax.vatRate }),
      ...(mainLine?.vat_exempt ? { vatExempt: true } : {}),
      ...(mainLine?.taxability_reason ? { taxabilityReason: mainLine.taxability_reason } : {}),
    },
  });
}

type RefundObservations = import('@/types/database').Database['public']['Functions']['observe_payment_refund']['Returns'];

export async function emitRefundIssuedWebhook(
  input: Parameters<typeof buildRefundIssuedPayloadFromTransaction>[0],
  recorded?: RefundObservations,
) {
  if (!input.stripeRefundId) return false;
  const { data, error } = recorded ? { data: recorded, error: null } : await input.supabaseClient.rpc('observe_payment_refund', {
    p_transaction_id: input.transaction.id, p_refund_id: input.stripeRefundId,
    p_amount: input.refundAmount, p_currency: input.refundCurrency || input.transaction.currency,
    p_status: input.refundStatus ?? null,
    p_initial_status: input.initialRefundStatus ?? input.refundStatus ?? null,
  });
  // The database answer (e.g. a refund bound to another order or amount) names why the delivery is retried.
  if (error || !data?.[0]) throw new Error(`Could not record refund state: ${error?.message ?? 'no state returned'}`);
  let emitted = false;
  for (const state of data) {
    if (state.notified_version >= state.refund_version) continue;
    const payload = await buildRefundIssuedPayloadFromTransaction(input);
    payload.refund.status = state.refund_status;
    payload.refund.statusVersion = state.refund_version;
    const event = state.refund_version === 1 ? 'refund.issued' : 'refund.updated';
    if (event === 'refund.updated') {
      payload.refund.previousStatus = state.previous_status;
      for (const key of ['net', 'tax', 'vatRate', 'vatExempt', 'taxabilityReason']) Reflect.deleteProperty(payload.refund, key);
    }
    await WebhookService.trigger(event, payload, input.supabaseClient, payload.product.id ?? undefined);
    const confirmation = await input.supabaseClient.rpc('confirm_refund_notification', {
      p_refund_id: input.stripeRefundId, p_version: state.refund_version,
    });
    if (confirmation.error) throw new Error('Could not confirm refund notification');
    emitted = true;
  }
  return emitted;
}

/** refund.issued queued by record_transfer_refund (business_events payload). */
interface TransferRefundEventData {
  transactionId: string;
  transferRefundId: string;
  refund: {
    amount: number; currency: string; reason: string | null; previousRefundedAmount: number; totalRefunded: number;
    isFullRefund: boolean; statusBefore: string; statusAfter: string; refundedAt: string;
    initiatedByAdminId: string | null; refundRequestId: string | null; source: 'admin' | 'api' | 'refund_request';
  };
}

/**
 * The refund.issued payload of a bank transfer refund, built from the committed event like a Stripe one
 * (customer, product, order, VAT breakdown for the credit note).
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (record_transfer_refund)
 */
export async function buildTransferRefundIssuedPayload(supabaseClient: AnySupabaseClient, data: TransferRefundEventData): Promise<RefundIssuedPayload> {
  const { data: transaction, error } = await supabaseClient
    .from('payment_transactions')
    .select('id, user_id, product_id, product_name, session_id, stripe_payment_intent_id, amount, currency, status, customer_email')
    .eq('id', data.transactionId)
    .maybeSingle();
  if (error || !transaction) throw new Error('Refunded order unavailable');
  const refund = data.refund;
  const payload = await buildRefundIssuedPayloadFromTransaction({
    supabaseClient,
    transaction,
    stripeRefundId: null,
    transferRefundId: data.transferRefundId,
    refundAmount: Number(refund.amount),
    refundCurrency: refund.currency,
    refundReason: refund.reason,
    refundStatus: 'succeeded',
    previousRefundedAmount: Number(refund.previousRefundedAmount),
    totalRefunded: Number(refund.totalRefunded),
    isFullRefund: refund.isFullRefund,
    statusBefore: refund.statusBefore,
    statusAfter: refund.statusAfter,
    refundedAt: refund.refundedAt,
    initiatedByAdminId: refund.initiatedByAdminId,
    ...(refund.refundRequestId ? { refundRequestId: refund.refundRequestId } : {}),
    source: refund.source,
  });
  // A transfer refund is recorded as succeeded and never changes: its first and only status version.
  payload.refund.statusVersion = 1;
  return payload;
}
