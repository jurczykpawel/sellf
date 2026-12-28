/**
 * Payments API v1 - Single Payment Operations
 *
 * GET   /api/v1/payments/:id          - Get payment details
 * PATCH /api/v1/payments/:id/metadata - Update payment metadata (merge, not replace)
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
  parseJsonBody,
  API_SCOPES,
} from '@/lib/api';
import { reservedMetadataKeys } from '@/lib/orders/reserved-metadata';
import { validateUUID } from '@/lib/validations/product';

interface RouteParams {
  params: Promise<{ id: string }>;
}

interface PaymentProductRelation {
  id: string;
  name: string;
  slug: string;
  price: number;
  currency: string;
  custom_checkout_fields: unknown;
  is_bundle: boolean;
}

function firstRelated<T>(value: unknown): T | null { return (Array.isArray(value) ? value[0] : value) as T ?? null; }

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

/**
 * GET /api/v1/payments/:id
 *
 * Get details of a specific payment transaction.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request);
    requireScope(auth, API_SCOPES.PAYMENTS_READ);
    const { id } = await params;

    // Validate ID format
    const idValidation = validateUUID(id);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid payment ID format');
    }

    const adminClient = auth.supabase;

    const { data: payment, error } = await adminClient
      .from('payment_transactions')
      .select(`
        id,order_number,sales_mode, tax_liability, presentment_amount, presentment_currency, base_currency, base_amount, fx_rate, fx_rate_mid, fx_margin_bps, fx_source, fx_rate_at,payment_provider,payment_due_at,subscription_id,transfer_details,order_details,
        transfer_mail_sent_at,reminder_mail_sent_at,cancelled_mail_sent_at,transfer_paid_mail_sent_at,
        transfer_mail_delivery_unknown,reminder_mail_delivery_unknown,cancelled_mail_delivery_unknown,transfer_paid_mail_delivery_unknown,
        reminder_at,release_at,invoice_hold_at,transfer_declared_at,transfer_declared_note,cancel_reason,cancel_note,reopened_at,provider_payment_ref,source_system,source_ref,source_gateway,
        customer_email,
        amount,
        currency,
        status,
        stripe_payment_intent_id,
        product_id,
        product_name,
        products(id, name, slug, price, currency, custom_checkout_fields, is_bundle),
        coupons!payment_transactions_coupon_id_fkey(code),
        coupon_redemptions(coupons!coupon_redemptions_coupon_id_fkey(code)),
        invoices(status,number,view_url,error,attempts),
        user_id,
        is_test_payment,
        session_id,
        refund_id,
        refund_status,
        refunded_amount,
        refunded_at,
        refunded_by,
        refund_reason,
        metadata,
        custom_field_values,
        delivery_consent,
        net_total,
        tax_total,
        tax_snapshot_status,
        created_at,
        updated_at
      `)
      .eq('id', id)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return apiError(request, 'NOT_FOUND', 'Payment not found');
      }
      console.error('Error fetching payment:', error);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch payment');
    }

    const { data: lineItems, error: lineError } = await adminClient.from('payment_line_items').select('*').eq('transaction_id', id);
    if (lineError) return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch payment items');

    // Null once the product was permanently deleted; the order keeps the purchase-time name.
    const productRelation = payment.products as unknown as PaymentProductRelation | null;
    let bundleComponents: Array<{ name: string; slug: string }> = [];
    if (productRelation?.is_bundle) {
      const components = await adminClient.from('bundle_items').select('component:products!bundle_items_component_product_id_fkey(name,slug)').eq('bundle_product_id', payment.product_id).order('display_order');
      if (components.error) return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch payment components');
      bundleComponents = (components.data ?? []).flatMap(row => { const value = firstRelated<{ name: string; slug: string }>(row.component); return value ? [value] : []; });
    }

    // Get user info if available
    let userInfo = null;
    if (payment.user_id) {
      const { data: user } = await adminClient
        .from('user_access_stats')
        .select('user_id, email')
        .eq('user_id', payment.user_id)
        .single();

      if (user) {
        userInfo = {
          id: user.user_id,
          email: user.email,
        };
      }
    }

    return jsonResponse(
      successResponse({
        id: payment.id,
        order_number: payment.order_number,
        ...paymentSalesFields(payment),
        user_id: payment.user_id, refunded_amount: payment.refunded_amount ?? 0,
        coupon_code: firstRelated<{ code: string }>(payment.coupons)?.code ?? firstRelated<{ code: string }>(firstRelated<{ coupons: unknown }>(payment.coupon_redemptions)?.coupons)?.code ?? null,
        invoice: firstRelated(payment.invoices) ?? null, payment_provider: payment.payment_provider, subscription_id: payment.subscription_id ?? null, payment_due_at: payment.payment_due_at,
        transfer_details: payment.transfer_details, order_details: payment.order_details, line_items: lineItems ?? [],
        transfer_mail_sent_at: payment.transfer_mail_sent_at,
        reminder_mail_sent_at: payment.reminder_mail_sent_at,
        cancelled_mail_sent_at: payment.cancelled_mail_sent_at,
        transfer_paid_mail_sent_at: payment.transfer_paid_mail_sent_at,
        transfer_mail_delivery_unknown: payment.transfer_mail_delivery_unknown,
        reminder_mail_delivery_unknown: payment.reminder_mail_delivery_unknown,
        cancelled_mail_delivery_unknown: payment.cancelled_mail_delivery_unknown,
        transfer_paid_mail_delivery_unknown: payment.transfer_paid_mail_delivery_unknown,
        reminder_at: payment.reminder_at, release_at: payment.release_at, invoice_hold_at: payment.invoice_hold_at, transfer_declared_at: payment.transfer_declared_at, transfer_declared_note: payment.transfer_declared_note, cancel_reason: payment.cancel_reason, cancel_note: payment.cancel_note ?? null, reopened_at: payment.reopened_at, provider_payment_ref: payment.provider_payment_ref ?? null,
        source_system: payment.source_system ?? null, source_ref: payment.source_ref ?? null, source_gateway: payment.source_gateway ?? null,
        customer_email: payment.customer_email,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        stripe_payment_intent_id: payment.stripe_payment_intent_id,
        product: (() => {
          const p = productRelation;
          if (!p) return { id: null, name: payment.product_name, slug: null, price: null, currency: null, is_bundle: false, custom_checkout_fields: null };
          return {
            id: p.id,
            name: p.name,
            slug: p.slug,
            price: p.price,
            currency: p.currency,
            is_bundle: p.is_bundle,
            ...(p.is_bundle ? { bundle_components: bundleComponents } : {}),
            custom_checkout_fields: Array.isArray(p.custom_checkout_fields) ? p.custom_checkout_fields : null,
          };
        })(),
        user: userInfo,
        is_test_payment: payment.is_test_payment,
        session_id: payment.session_id,
        net_total: payment.net_total,
        tax_total: payment.tax_total,
        tax_snapshot_status: payment.tax_snapshot_status,
        refund: payment.refund_id ? {
          id: payment.refund_id,
          status: payment.refund_status,
          amount: payment.refunded_amount,
          refunded_at: payment.refunded_at,
          refunded_by: payment.refunded_by,
          reason: payment.refund_reason,
        } : null,
        metadata: payment.metadata,
        custom_field_values: payment.custom_field_values ?? null,
        delivery_consent: payment.delivery_consent ?? null,
        created_at: payment.created_at,
        updated_at: payment.updated_at,
      }),
      request
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

/**
 * PATCH /api/v1/payments/:id
 *
 * Update payment metadata. Merges with existing metadata (does not replace).
 * Only the `metadata` field can be modified — all other fields are read-only.
 * Keys the shop uses are refused (@see lib/orders/reserved-metadata.ts); the merged object is capped at 32 KB.
 *
 * Body: { metadata: { ... } }
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.PAYMENTS_WRITE]);
    const { id } = await params;

    const idValidation = validateUUID(id);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid payment ID format');
    }

    const body = await parseJsonBody<Record<string, unknown>>(request);

    // Only metadata is writable
    if (!body.metadata || typeof body.metadata !== 'object' || Array.isArray(body.metadata)) {
      return apiError(request, 'VALIDATION_ERROR', 'Body must contain a metadata object');
    }

    // Reject if any other fields are present
    const allowedKeys = ['metadata'];
    const extraKeys = Object.keys(body).filter(k => !allowedKeys.includes(k));
    if (extraKeys.length > 0) {
      return apiError(request, 'VALIDATION_ERROR', `Only metadata can be modified. Unexpected fields: ${extraKeys.join(', ')}`);
    }

    const patch = body.metadata as Record<string, unknown>;
    const reserved = reservedMetadataKeys(patch);
    if (reserved.length > 0) {
      return apiError(request, 'VALIDATION_ERROR', `These metadata keys are used by the shop and cannot be changed: ${reserved.join(', ')}`);
    }

    const { data, error: updateError } = await auth.supabase.rpc('merge_order_metadata', {
      p_transaction_id: id,
      p_patch: patch as unknown as Record<string, never>,
      p_actor: auth.admin.userId,
      ...(auth.method === 'api_key' ? { p_api_key_id: auth.apiKey.id } : {}),
    });
    if (updateError) {
      if (updateError.message.includes('metadata_too_large')) {
        return apiError(request, 'VALIDATION_ERROR', 'Order metadata may hold at most 32 KB');
      }
      console.error('Error updating payment metadata:', updateError);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to update metadata');
    }
    if (!data) return apiError(request, 'NOT_FOUND', 'Payment not found');
    const updated = data as { id: string; metadata: Record<string, unknown>; updated_at: string };

    return jsonResponse(successResponse({
      id: updated.id,
      metadata: updated.metadata,
      updated_at: updated.updated_at,
    }), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}
