/**
 * Shared webhook payload builder for purchase.completed events.
 *
 * Deduplicates payload construction from:
 * - verify-payment.ts (Checkout Session flow + Payment Intent flow)
 * - webhooks/stripe/route.ts (Checkout Session handler + Payment Intent handler)
 *
 * @see /lib/payment/verify-payment.ts
 * @see /app/api/webhooks/stripe/route.ts
 */

import { resolveCustomerLocale } from '@/lib/webhooks/customer-locale';
import { toMinorUnits } from '@/lib/currency/minor-units';
import { readOrderDetails } from '@/lib/checkout-modules/order-details';
import { formatCustomFieldsForDisplay } from '@/lib/format-custom-fields';
import { webhookSalesFields, type WebhookSalesFields } from '@/lib/payments/sales-fields';
import type { ExchangeRow } from '@/lib/fx/base';
import type { WebhookAttribution } from '@/lib/attribution/report';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WebhookOrderDetails } from '@/lib/checkout-modules/order-details';
import type { DisplayCustomField } from '@/lib/format-custom-fields';
import type { CustomFieldDefinition } from '@/lib/validations/custom-checkout-fields';
import type { OrderTaxSnapshot } from '@/lib/services/tax-snapshot';
import { describeTaxId } from '@/lib/validation/tax-id';
import type { TaxIdType } from '@/lib/validation/tax-id';

type AnySupabaseClient = SupabaseClient<any, any, any>;

export interface ProductDetail {
  sessionId?: string; sessionStartsAt?: string | null; sessionLabel?: string | null; tierId?: string | null; tierLabel?: string | null;
  id: string;
  name: string;
  slug: string;
  price: number;
  currency: string;
  icon: string | null;
  // VAT snapshot for this line (present when tax was captured). Amounts in MINOR units.
  net?: number | null;
  tax?: number | null;
  gross?: number | null;
  vatRate?: number | null;
  vatExempt?: boolean;
  taxBehavior?: 'inclusive' | 'exclusive' | null;
  taxabilityReason?: string | null;
}

export interface PurchaseWebhookData {
  amountUnit: 'minor';
  customer: {
    email: string;
    locale: 'pl' | 'en';
    firstName: string | null;
    lastName: string | null;
    userId: string | null;
  };
  product: ProductDetail | { id: string };
  bumpProduct: ProductDetail | null;
  bumpProducts: ProductDetail[];
  /**
   * Components of a purchased bundle (`is_bundle=true`), resolved from `bundle_items`.
   * Empty for non-bundle purchases (mirrors the `bumpProducts[]` pattern). Mode 1a:
   * components are NOT separate taxed lines, so these carry basic product detail only
   * (no per-line tax snapshot, unlike bumps).
   */
  bundleComponents: ProductDetail[];
  order: WebhookSalesFields & {
    amount: number | null;
    currency: string | null;
    orderId?: string;
    orderNumber?: number;
    /** How the order was paid: `stripe` (card, or a transfer order paid online) or `bank_transfer`. */
    settledVia?: string | null;
    /** Consent to immediate delivery: what was accepted, `{ required: false }`, or null without a record. */
    deliveryConsent?: unknown;
    sessionId?: string;
    paymentIntentId: string | null | undefined;
    couponId: string | null;
    isGuest: boolean | undefined;
    // Order-level tax totals (MINOR units), present when tax was captured.
    netTotal: number | null;
    taxTotal: number | null;
    grossTotal: number | null;
    taxMismatch?: 'country' | 'tax_id' | 'both';
    taxSnapshotStatus: OrderTaxSnapshot['status'];
  };
  orderDetails?: WebhookOrderDetails;
  invoice?: {
    number?: string; viewUrl?: string;
    recipient?: WebhookOrderDetails['recipient'];
    needsInvoice?: boolean;
    nip?: string | null;
    /** pl_nip | eu_vat | other, from the company country; null without a tax id. */
    taxIdType?: TaxIdType | null;
    taxIdCountry?: string | null;
    companyName?: string | null;
    address?: string | null;
    city?: string | null;
    postalCode?: string | null;
    country?: string | null;
  };
  /**
   * Custom checkout-field answers, resolved against the product's
   * `custom_checkout_fields` definitions. Omitted when the seller didn't
   * configure any fields or the buyer didn't submit any values.
   */
  customFields?: DisplayCustomField[];
  source?: string;
  /**
   * Licenses issued for this order — one entry per licensable product in
   * `[productId, ...bundleComponentIds]`. Present only when at least one issued.
   * Replaces the former singular `license` field (breaking).
   */
  licenses?: Array<{ productId: string; token: string; kid: string; jwksUrl: string; expiresAt: string | null }>;
  /** Where the purchase came from, frozen at purchase (@see lib/attribution/report.ts). Absent when none was recorded. */
  attribution?: WebhookAttribution;
}

function taxIdWebhookFields(nip: string | null | undefined, country: string | null | undefined): { taxIdType: TaxIdType | null; taxIdCountry: string | null } {
  const taxId = describeTaxId(nip, country);
  return { taxIdType: taxId?.type ?? null, taxIdCountry: taxId?.country ?? null };
}

export interface EventWebhookLine { product_id: string; session_id: string | null; session_starts_at: string | null; session_label: string | null; tier_id: string | null; tier_label: string | null }
export interface BuildWebhookPayloadParams {
  salesMode?: string | null;
  eventLines?: EventWebhookLine[];
  supabaseClient: AnySupabaseClient;
  customerEmail: string;
  userId: string | null;
  productId: string;
  bumpProductIds: string[];
  /**
   * Component product ids of a purchased bundle (from `bundle_items`, ordered by
   * `display_order`). `[]` for a non-bundle product. Fetched as basic ProductDetail
   * into `bundleComponents` — mode 1a, so NO per-line tax snapshot is applied.
   */
  componentProductIds?: string[];
  metadata: Record<string, string | undefined> | null;
  amount: number | null;
  currency: string | null;
  sessionId?: string;
  paymentIntentId: string | null | undefined;
  couponId: string | null;
  isGuest: boolean | undefined;
  source?: string;
  /**
   * JSONB `custom_field_values` recorded on the buyer's payment_transactions
   * row. Resolved against the product's `custom_checkout_fields` definitions
   * before landing in the webhook payload.
   */
  customFieldValues?: Record<string, unknown> | null;
  /** Stored details from the reconciled transaction, including offline orders. */
  orderDetails?: unknown;
  /** Per-line tax snapshot captured from Stripe (added per product/bump + order totals). */
  taxSnapshot?: OrderTaxSnapshot;
  /** The saved order, for the exchange fields of a converted one. */
  exchange?: Partial<ExchangeRow>;
  /**
   * Stripe Checkout `customer_details`. In the EMBED flow the buyer's NIP + billing address
   * are collected by Stripe (tax_id_collection / billing_address_collection), not by Sellf's
   * own invoice section — so they live here, not in `metadata`. Used as the invoice source
   * when `metadata.needs_invoice` is absent, so embed B2B purchases carry faktura data too.
   */
  stripeCustomerDetails?: {
    name?: string | null;
    tax_ids?: Array<{ value?: string | null }> | null;
    address?: { line1?: string | null; city?: string | null; postal_code?: string | null; country?: string | null } | null;
  } | null;
}

/**
 * Apply a captured tax line to a product/bump detail (matched by productId).
 * Returns the detail unchanged when no snapshot line matches.
 */
function applyLineTax(
  detail: ProductDetail,
  taxSnapshot: OrderTaxSnapshot | undefined,
  vatExemptById: Map<string, boolean>,
): ProductDetail {
  const line = taxSnapshot?.lines.find((l) => l.productId === detail.id);
  if (!line) return { ...detail, net: null, tax: null, gross: null, vatRate: null, taxBehavior: null, taxabilityReason: null };
  return {
    ...detail,
    net: line.netAmount,
    tax: line.taxAmount,
    gross: line.grossAmount,
    vatRate: line.vatRate,
    // Product vat_exempt is the label only in local mode. Under Stripe Tax, Stripe decides
    // taxability (taxabilityReason) — never claim exemption from the seller's PL flag.
    vatExempt: taxSnapshot?.stripeTaxApplied ? false : (line.vatExempt ?? vatExemptById.get(detail.id) ?? false),
    taxBehavior: line.taxBehavior,
    taxabilityReason: line.taxabilityReason,
  };
}

/**
 * Fetch product details and build a purchase.completed webhook payload.
 *
 * Fetches product info from the database (main product + bumps) and constructs
 * the standardized PurchaseWebhookData object.
 */
export async function buildPurchaseWebhookPayload(
  params: BuildWebhookPayloadParams
): Promise<PurchaseWebhookData> {
  const {
    supabaseClient, customerEmail, userId, productId, bumpProductIds,
    componentProductIds = [],
    metadata, amount, currency, sessionId, paymentIntentId,
    couponId, isGuest, source, customFieldValues, taxSnapshot, stripeCustomerDetails,
  } = params;

  // Fetch main product details (incl. vat_exempt for the tax-snapshot label)
  const { data: productDetails } = await supabaseClient
    .from('products')
    .select('id, name, slug, price, currency, icon, custom_checkout_fields, vat_exempt, checkout_profile')
    .eq('id', productId)
    .single();

  // vat_exempt per product (label authority in local tax mode) — keyed by id.
  const vatExemptById = new Map<string, boolean>();
  if (productDetails) vatExemptById.set(productDetails.id, productDetails.vat_exempt ?? false);

  // Fetch bump product details (batch)
  let bumpProductDetailsList: ProductDetail[] = [];
  if (bumpProductIds.length > 0) {
    const { data: bumps } = await supabaseClient
      .from('products')
      .select('id, name, slug, price, currency, icon, vat_exempt')
      .in('id', bumpProductIds);
    if (bumps) {
      bumpProductDetailsList = bumps.map((b) => ({
        id: b.id, name: b.name, slug: b.slug, price: b.price, currency: b.currency, icon: b.icon,
      }));
      for (const b of bumps) vatExemptById.set(b.id, b.vat_exempt ?? false);
    }
  }

  // Fetch bundle component details (batch). Mode 1a: components are not separate taxed lines,
  // so we carry basic product detail only — NO applyLineTax (unlike bumps). Preserve the
  // bundle_items display_order resolved by the caller.
  let bundleComponentDetails: ProductDetail[] = [];
  if (componentProductIds.length > 0) {
    const { data: components } = await supabaseClient
      .from('products')
      .select('id, name, slug, price, currency, icon')
      .in('id', componentProductIds);
    if (components) {
      const byId = new Map<string, ProductDetail>(
        components.map((c) => [
          c.id,
          { id: c.id, name: c.name, slug: c.slug, price: c.price, currency: c.currency, icon: c.icon },
        ]),
      );
      bundleComponentDetails = componentProductIds
        .map((id) => byId.get(id))
        .filter((c): c is ProductDetail => c !== undefined);
    }
  }

  const webhookData: PurchaseWebhookData = {
    amountUnit: 'minor',
    customer: {
      email: customerEmail,
      locale: await resolveCustomerLocale(supabaseClient, metadata?.locale),
      firstName: metadata?.first_name || readOrderDetails(params.orderDetails).buyer?.first_name || null,
      lastName: metadata?.last_name || readOrderDetails(params.orderDetails).buyer?.last_name || null,
      userId,
    },
    product: productDetails
      ? applyLineTax(
          {
            id: productDetails.id,
            name: productDetails.name,
            slug: productDetails.slug,
            price: productDetails.price,
            currency: productDetails.currency,
            icon: productDetails.icon,
          },
          taxSnapshot,
          vatExemptById,
        )
      : { id: productId },
    // Backward compat: first bump as bumpProduct
    bumpProduct: bumpProductDetailsList.length > 0
      ? applyLineTax(bumpProductDetailsList[0], taxSnapshot, vatExemptById)
      : null,
    bumpProducts: bumpProductDetailsList.map((b) => applyLineTax(b, taxSnapshot, vatExemptById)),
    bundleComponents: bundleComponentDetails,
    order: {
      ...webhookSalesFields({ ...params.exchange, sales_mode: params.salesMode, ...taxSnapshot?.managed }),
      amount,
      // ISO 4217 in upper case like every other event; Stripe reports it in lower case.
      currency: currency ? currency.toUpperCase() : null,
      ...(sessionId && { sessionId }),
      paymentIntentId,
      couponId,
      isGuest,
      netTotal: taxSnapshot?.netTotal ?? null, taxTotal: taxSnapshot?.taxTotal ?? null, grossTotal: amount, taxSnapshotStatus: taxSnapshot?.status ?? 'unavailable',
    },
    ...(source && { source }),
  };

  for (const detail of new Set([webhookData.product, ...webhookData.bumpProducts, ...webhookData.bundleComponents])) {
    if ('price' in detail && typeof detail.price === 'number' && 'currency' in detail && typeof detail.currency === 'string') detail.price = toMinorUnits(detail.price, detail.currency);
  }
  for (const detail of [webhookData.product, ...webhookData.bumpProducts]) {
    const line = params.eventLines?.find(l => l.product_id === detail.id && l.session_id);
    if (line) Object.assign(detail, { sessionId: line.session_id, sessionStartsAt: line.session_starts_at, sessionLabel: line.session_label, tierId: line.tier_id, tierLabel: line.tier_label });
  }
  if (webhookData.bumpProduct) Object.assign(webhookData.bumpProduct, webhookData.bumpProducts[0]);

  // Add invoice data if requested. On-site (Sellf's invoice section) writes it to metadata;
  // embed collects NIP + address via Stripe → read from customer_details as the fallback,
  // treating a provided tax id as a faktura request (B2B). Without this, embed purchases
  // would emit no invoice data and integrations would issue incomplete fakturas.
  if (productDetails?.checkout_profile) {
    const d = readOrderDetails(params.orderDetails);
    webhookData.orderDetails = {
      buyer: d.buyer ?? null, recipient: d.recipient ?? null, phone: d.phone ?? null,
      participants: d.participants ?? null, quantity: d.quantity ?? null,
    };
    if (d.buyer?.needs_invoice || d.buyer?.type === 'organization') {
      webhookData.invoice = {
        needsInvoice: true, nip: d.buyer.nip || null, companyName: d.buyer.company_name || null,
        address: d.buyer.address || null, city: d.buyer.city || null,
        postalCode: d.buyer.postal_code || null, country: d.buyer.country || null,
        ...taxIdWebhookFields(d.buyer.nip, d.buyer.country),
        ...(d.recipient?.differs && { recipient: d.recipient }),
      };
    }
  } else if (metadata?.needs_invoice === 'true') {
    // The standard checkout stores a different invoice recipient (shop setting) with the order.
    const recipient = readOrderDetails(params.orderDetails).recipient;
    webhookData.invoice = {
      needsInvoice: true,
      nip: metadata.nip || null,
      companyName: metadata.company_name || null,
      address: metadata.address || null,
      city: metadata.city || null,
      postalCode: metadata.postal_code || null,
      country: metadata.country || null,
      ...taxIdWebhookFields(metadata.nip, metadata.country),
      ...(recipient?.differs && { recipient }),
    };
  } else {
    const taxId = stripeCustomerDetails?.tax_ids?.find((t) => t.value)?.value ?? null;
    if (taxId) {
      const a = stripeCustomerDetails?.address;
      webhookData.invoice = {
        needsInvoice: true,
        nip: taxId,
        companyName: stripeCustomerDetails?.name || null,
        address: a?.line1 || null,
        city: a?.city || null,
        postalCode: a?.postal_code || null,
        country: a?.country || null,
        ...taxIdWebhookFields(taxId, a?.country),
      };
    }
  }

  // Attach resolved custom-checkout-field answers if the seller had any defined
  // AND the buyer submitted at least one non-empty value. Webhooks default to
  // English labels — receivers that need a locale-specific copy can re-resolve
  // from `custom_checkout_fields` on the product (also surfaced via the v1 API).
  const productCustomFields = (productDetails as { custom_checkout_fields?: unknown } | null)
    ?.custom_checkout_fields;
  const definitions: CustomFieldDefinition[] | null = Array.isArray(productCustomFields)
    ? (productCustomFields as CustomFieldDefinition[])
    : null;
  if (definitions && customFieldValues) {
    const resolved = formatCustomFieldsForDisplay(customFieldValues, definitions, 'en');
    if (resolved.length > 0) {
      webhookData.customFields = resolved;
    }
  }

  return webhookData;
}
