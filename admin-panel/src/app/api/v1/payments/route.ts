/**
 * Payments API v1 - List Payments
 *
 * GET /api/v1/payments - List payment transactions with filters and pagination
 */

import { paymentSalesFields } from '@/lib/payments/sales-fields';
import { NextRequest } from 'next/server';
import {
  handleCorsPreFlight,
  jsonResponse,
  apiError,
  authenticate,
  requireScope,
  handleApiError,
  successResponse,
  API_SCOPES,
} from '@/lib/api';
import { parseLimit, applyCursorToQuery, createPaginationResponse, validateCursor } from '@/lib/api/pagination';
import { parseSearchParam } from '@/lib/api/filters';
import { escapeIlikePattern, validateUUID } from '@/lib/validations/product';
import { applyPaymentDateRange, paymentDateSchema, paymentSearchQuery, VALID_PAYMENT_STATUSES } from '@/lib/payments/search';
import { firstRelated } from '@/lib/supabase/relations';
import { PURCHASE_ATTRIBUTION_COLUMNS, toPurchaseAttributionView } from '@/lib/attribution/report';
import type { PaymentTransactionLineItem } from '@/types/payment';
import type { PurchaseAttributionView } from '@/lib/attribution/report';

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

/**
 * GET /api/v1/payments
 *
 * List payment transactions with optional filters.
 *
 * Query params:
 * - cursor: string (pagination cursor)
 * - limit: number (default 50, max 100)
 * - status: 'all' | 'pending' | 'completed' | 'refunded' | 'partially_refunded' | 'disputed' | 'abandoned' (default 'all')
 * - product_id: string (filter by product)
 * - email: string (filter by customer email substring)
 * - search: string, max 200 chars (exact order number such as `1300` or `#1300`, or free-text match across customer email,
 *   Stripe session id, Stripe payment intent id, exact transaction id, and product name/slug)
 * - date_from: ISO 8601 date or date-time with Z/offset (paymentDateSchema); anything else is 400
 * - date_to: same format as date_from
 * - sort: string (default '-created_at')
 * - embed: 'attribution' — adds `attribution` (frozen purchase source, @see lib/attribution/report.ts)
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticate(request);
    requireScope(auth, API_SCOPES.PAYMENTS_READ);

    const adminClient = auth.supabase;
    const { searchParams } = request.nextUrl;

    // Parse params
    const cursor = searchParams.get('cursor');
    const limit = parseLimit(searchParams.get('limit'));
    const status = searchParams.get('status') || 'all';
    const productId = searchParams.get('product_id');
    const email = searchParams.get('email');
    const search = parseSearchParam(searchParams.get('search'));
    const dateFrom = searchParams.get('date_from');
    const dateTo = searchParams.get('date_to');
    const sort = searchParams.get('sort') || '-created_at';

    // Validate cursor
    const cursorError = validateCursor(cursor);
    if (cursorError) {
      return apiError(request, 'INVALID_INPUT', cursorError);
    }

    if (search.length > 200) {
      return apiError(request, 'INVALID_INPUT', 'Search query must be 200 characters or less');
    }

    // An unreadable date must not widen the list to every payment.
    for (const [param, value] of [['date_from', dateFrom], ['date_to', dateTo]] as const) {
      if (value !== null && !paymentDateSchema.safeParse(value).success) {
        return apiError(request, 'INVALID_INPUT', `Invalid ${param}: use an ISO 8601 date`, { [param]: ['invalid'] });
      }
    }

    // Build query
    let query = paymentSearchQuery(adminClient, search)
      .select(`
        id,order_number,sales_mode, tax_liability, presentment_amount, presentment_currency, base_currency, base_amount, fx_rate, fx_rate_mid, fx_margin_bps, fx_source, fx_rate_at,
        customer_email,
        amount,
        currency,
        status,
        stripe_payment_intent_id,
        product_id,
        product_name,
        products(name, slug, custom_checkout_fields, is_bundle),
        user_id,
        is_test_payment,
        session_id,
        metadata,
        coupons!payment_transactions_coupon_id_fkey(code),
        coupon_redemptions(coupons!coupon_redemptions_coupon_id_fkey(code)),
        custom_field_values,
        delivery_consent,
        order_details,
        payment_provider,payment_due_at,transfer_details,subscription_id,
        transfer_mail_sent_at,reminder_mail_sent_at,cancelled_mail_sent_at,transfer_paid_mail_sent_at,
        transfer_mail_delivery_unknown,reminder_mail_delivery_unknown,cancelled_mail_delivery_unknown,transfer_paid_mail_delivery_unknown,
        reminder_at,release_at,invoice_hold_at,transfer_declared_at,transfer_declared_note,cancel_reason,cancel_note,reopened_at,provider_payment_ref,source_system,source_ref,source_gateway,
        invoices(status,number,view_url,error,attempts),
        refund_id,
        refund_status,
        refunded_amount,
        refunded_at,
        refund_reason,
        refunded_by,
        net_total,
        tax_total,
        tax_snapshot_status,
        created_at,
        updated_at
      `);

    // Filter by status
    if (status !== 'all') {
      if (!VALID_PAYMENT_STATUSES.includes(status)) {
        return apiError(request, 'INVALID_INPUT', `Invalid status. Valid values: all, ${VALID_PAYMENT_STATUSES.join(', ')}`);
      }
      query = query.eq('status', status);
    }

    // Filter by product
    if (productId) {
      const productIdValidation = validateUUID(productId);
      if (!productIdValidation.isValid) {
        return apiError(request, 'INVALID_INPUT', 'Invalid product_id format');
      }
      query = query.eq('product_id', productId);
    }

    if (email) {
      if (email.length > 254) {
        return apiError(request, 'INVALID_INPUT', 'Email filter must be 254 characters or less');
      }
      const escapedEmail = escapeIlikePattern(email);
      query = query.ilike('customer_email', `%${escapedEmail}%`);
    }



    // Filter by date range
    query = applyPaymentDateRange(query, dateFrom, dateTo);

    // Sorting
    const isDescending = sort.startsWith('-');
    const sortField = isDescending ? sort.slice(1) : sort;
    const allowedSortFields = ['created_at', 'amount', 'customer_email'];

    if (!allowedSortFields.includes(sortField)) {
      return apiError(request, 'INVALID_INPUT', `Invalid sort field. Allowed: ${allowedSortFields.join(', ')}`);
    }

    const orderDirection = isDescending ? 'desc' : 'asc';

    // Apply cursor pagination
    query = applyCursorToQuery(query, cursor, sortField, orderDirection);

    query = query
      .order(sortField, { ascending: !isDescending })
      .order('id', { ascending: !isDescending })
      .limit(limit + 1);

    const { data: payments, error } = await query;

    if (error) {
      console.error('Error fetching payments:', error);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch payments');
    }

    const paymentRows = payments ?? [];
    const transactionIds = paymentRows.map(p => p.id);
    const lineItemsByTransactionId = new Map<string, PaymentTransactionLineItem[]>();

    if (transactionIds.length > 0) {
      const { data: lineItems, error: lineItemsError } = await adminClient
        .from('payment_line_items')
        .select(`
          id,
          transaction_id,
          product_id,
          item_type,
          product_name,
          quantity,
          unit_price,
          total_price,
          discounted_total,
          currency,
          metadata,
          net_amount,
          tax_amount,
          vat_rate,
          tax_behavior,
          vat_exempt,
          taxability_reason,
          tax_breakdown
        `)
        .in('transaction_id', transactionIds)
        .order('created_at', { ascending: true });

      if (lineItemsError) {
        console.error('Error fetching payment line items:', lineItemsError);
        return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch payment line items');
      }

      for (const item of lineItems ?? []) {
        if (!item.transaction_id || !item.id || !item.item_type) {
          continue;
        }

        const normalizedItem: PaymentTransactionLineItem = {
          id: item.id,
          transaction_id: item.transaction_id,
          product_id: item.product_id,
          item_type: item.item_type,
          product_name: item.product_name,
          quantity: item.quantity ?? 1,
          unit_price: item.unit_price ?? 0,
          total_price: item.total_price ?? 0,
          discounted_total: item.discounted_total,
          currency: item.currency ?? 'usd',
          metadata: item.metadata,
          // VAT snapshot (minor units; null on legacy/uncaptured rows)
          net_amount: item.net_amount,
          tax_amount: item.tax_amount,
          vat_rate: item.vat_rate,
          tax_behavior: item.tax_behavior as PaymentTransactionLineItem['tax_behavior'],
          vat_exempt: item.vat_exempt ?? undefined,
          taxability_reason: item.taxability_reason,
          tax_breakdown: item.tax_breakdown as unknown as PaymentTransactionLineItem['tax_breakdown'],
        };

        const existingItems = lineItemsByTransactionId.get(item.transaction_id) ?? [];
        existingItems.push(normalizedItem);
        lineItemsByTransactionId.set(item.transaction_id, existingItems);
      }
    }

    // Optional per-order purchase source (immutable snapshot; null for orders without one).
    const embedAttribution = (searchParams.get('embed') ?? '').split(',').map(v => v.trim()).includes('attribution');
    const attributionByTransactionId = new Map<string, PurchaseAttributionView>();
    if (embedAttribution && transactionIds.length > 0) {
      const { data: attributionRows, error: attributionError } = await adminClient
        .from('purchase_attribution')
        .select(PURCHASE_ATTRIBUTION_COLUMNS)
        .in('transaction_id', transactionIds);
      if (attributionError) {
        console.error('Error fetching purchase attribution:', attributionError);
        return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch purchase attribution');
      }
      for (const row of (attributionRows ?? []) as unknown as Array<Parameters<typeof toPurchaseAttributionView>[0] & { transaction_id: string | null }>) {
        if (row.transaction_id) attributionByTransactionId.set(row.transaction_id, toPurchaseAttributionView(row));
      }
    }

    // Derive bundle components for bundle transactions (light: one batch query,
    // name/slug only). Non-bundle transactions get no bundle_components field.
    const bundleProductIds = Array.from(
      new Set(
        paymentRows
          .filter(p => (p.products as unknown as { is_bundle?: boolean } | null)?.is_bundle && p.product_id)
          .map(p => p.product_id as string),
      ),
    );
    const bundleComponentsByProductId = new Map<string, Array<{ name: string; slug: string }>>();

    if (bundleProductIds.length > 0) {
      const { data: bundleItems, error: bundleError } = await adminClient
        .from('bundle_items')
        .select('bundle_product_id, display_order, component:products!bundle_items_component_product_id_fkey(name, slug)')
        .in('bundle_product_id', bundleProductIds)
        .order('display_order', { ascending: true });

      if (bundleError) {
        console.error('Error fetching bundle components:', bundleError);
      } else {
        for (const item of bundleItems ?? []) {
          if (!item.bundle_product_id) continue;
          const component = firstRelated<{ name: string; slug: string }>(item.component);
          if (!component) continue;
          const existing = bundleComponentsByProductId.get(item.bundle_product_id) ?? [];
          existing.push({ name: component.name, slug: component.slug });
          bundleComponentsByProductId.set(item.bundle_product_id, existing);
        }
      }
    }

    // Transform response
    const transformedItems = paymentRows.map(p => {
      const productRel = p.products as unknown as {
        name: string;
        slug: string;
        custom_checkout_fields: unknown;
        is_bundle?: boolean;
      } | null;
      return {
        id: p.id,
        order_number: p.order_number,
        ...paymentSalesFields(p),
        customer_email: p.customer_email,
        amount: p.amount,
        currency: p.currency,
        status: p.status,
        payment_provider: p.payment_provider, payment_due_at: p.payment_due_at, transfer_details: p.transfer_details, subscription_id: p.subscription_id ?? null,
        reminder_at: p.reminder_at, release_at: p.release_at, invoice_hold_at: p.invoice_hold_at, transfer_declared_at: p.transfer_declared_at, transfer_declared_note: p.transfer_declared_note, cancel_reason: p.cancel_reason, cancel_note: p.cancel_note ?? null, reopened_at: p.reopened_at, provider_payment_ref: p.provider_payment_ref ?? null,
        source_system: p.source_system ?? null, source_ref: p.source_ref ?? null, source_gateway: p.source_gateway ?? null,
        transfer_mail_sent_at: p.transfer_mail_sent_at,
        reminder_mail_sent_at: p.reminder_mail_sent_at,
        cancelled_mail_sent_at: p.cancelled_mail_sent_at,
        transfer_paid_mail_sent_at: p.transfer_paid_mail_sent_at,
        transfer_mail_delivery_unknown: p.transfer_mail_delivery_unknown,
        reminder_mail_delivery_unknown: p.reminder_mail_delivery_unknown,
        cancelled_mail_delivery_unknown: p.cancelled_mail_delivery_unknown,
        transfer_paid_mail_delivery_unknown: p.transfer_paid_mail_delivery_unknown,
        stripe_payment_intent_id: p.stripe_payment_intent_id,
        product: {
          id: p.product_id,
          // Purchase-time name once the product was permanently deleted.
          name: productRel?.name ?? p.product_name,
          slug: productRel?.slug,
          custom_checkout_fields: Array.isArray(productRel?.custom_checkout_fields)
            ? productRel.custom_checkout_fields
            : null,
          is_bundle: productRel?.is_bundle ?? false,
          // Derived component list (name/slug) for bundle transactions; omitted for non-bundles.
          ...(productRel?.is_bundle && p.product_id
            ? { bundle_components: bundleComponentsByProductId.get(p.product_id) ?? [] }
            : {}),
        },
        coupon_code: firstRelated<{ code: string }>(p.coupons)?.code ?? firstRelated<{ code: string }>(firstRelated<{ coupons: unknown }>(p.coupon_redemptions)?.coupons)?.code ?? null,
        invoice: firstRelated(p.invoices) ?? null,
        line_items: lineItemsByTransactionId.get(p.id) ?? [],
        net_total: p.net_total,
        tax_total: p.tax_total,
        tax_snapshot_status: p.tax_snapshot_status,
        user_id: p.user_id,
        is_test_payment: p.is_test_payment,
        session_id: p.session_id,
        metadata: p.metadata ?? {},
        custom_field_values: p.custom_field_values ?? null,
        delivery_consent: p.delivery_consent ?? null,
        order_details: p.order_details ?? null,
        refunded_amount: p.refunded_amount ?? 0,
        refund: p.refund_id ? {
          id: p.refund_id,
          status: p.refund_status,
          amount: p.refunded_amount,
          refunded_at: p.refunded_at,
          reason: p.refund_reason,
          refunded_by: p.refunded_by,
        } : null,
        created_at: p.created_at,
        updated_at: p.updated_at,
        ...(embedAttribution ? { attribution: attributionByTransactionId.get(p.id) ?? null } : {}),
      };
    });

    const { items, pagination } = createPaginationResponse(
      transformedItems,
      limit,
      sortField,
      orderDirection,
      cursor
    );

    return jsonResponse(successResponse(items, pagination), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}
