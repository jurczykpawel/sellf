/**
 * Refund Requests API v1 - Single Refund Request Operations
 *
 * GET /api/v1/refund-requests/:id - Get refund request details
 * PATCH /api/v1/refund-requests/:id - Approve or reject refund request
 */

import { NextRequest } from 'next/server';
import {
  handleCorsPreFlight,
  jsonResponse,
  apiError,
  authenticate,
  handleApiError,
  parseJsonBody,
  successResponse,
  API_SCOPES,
} from '@/lib/api';
import { validateUUID } from '@/lib/validations/product';
import { getStripeServer } from '@/lib/stripe/server';
import { stripeInstanceMetadata } from '@/lib/stripe/instance-marker';
import { revokeTransactionAccess } from '@/lib/services/access-revocation';
import { emitRefundIssuedWebhook } from '@/lib/services/refund-webhook-payload';
import { getPaymentRefundStatus, isRefundablePaymentStatus } from '@/lib/refunds/payment-status';
import { buildRefundApprovalLog, canProcessRefundRequest, remainingRefundableAmount } from '@/lib/refunds/flow';
import { accessActor } from '@/lib/services/business-events';

interface RouteParams {
  params: Promise<{ id: string }>;
}

interface RefundProductRelation {
  id: string;
  name: string;
  slug: string;
  price: number;
  currency: string;
}

interface RefundTransactionRelation {
  id: string;
  customer_email: string;
  amount: number;
  currency: string;
  status: string;
  stripe_payment_intent_id: string | null;
  created_at: string;
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

/**
 * GET /api/v1/refund-requests/:id
 *
 * Get details of a specific refund request.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.REFUND_REQUESTS_READ]);
    const { id } = await params;

    // Validate ID format
    const idValidation = validateUUID(id);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid refund request ID format');
    }

    const adminClient = auth.supabase;

    const { data: refundRequest, error } = await adminClient
      .from('refund_requests')
      .select(`
        id,
        user_id,
        product_id,
        transaction_id,
        customer_email,
        requested_amount,
        currency,
        reason,
        status,
        admin_id,
        admin_response,
        processed_at,
        created_at,
        updated_at,
        product:products (
          id,
          name,
          slug,
          price,
          currency
        ),
        transaction:payment_transactions (
          id,
          customer_email,
          amount,
          currency,
          status,
          stripe_payment_intent_id,
          created_at
        )
      `)
      .eq('id', id)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return apiError(request, 'NOT_FOUND', 'Refund request not found');
      }
      console.error('Error fetching refund request:', error);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch refund request');
    }

    // Transform response
    const response = {
      id: refundRequest.id,
      user_id: refundRequest.user_id,
      product_id: refundRequest.product_id,
      transaction_id: refundRequest.transaction_id,
      customer_email: refundRequest.customer_email,
      requested_amount: refundRequest.requested_amount,
      currency: refundRequest.currency,
      reason: refundRequest.reason,
      status: refundRequest.status,
      admin_id: refundRequest.admin_id,
      admin_response: refundRequest.admin_response,
      processed_at: refundRequest.processed_at,
      created_at: refundRequest.created_at,
      updated_at: refundRequest.updated_at,
      product: refundRequest.product ? (() => {
        const p = refundRequest.product as unknown as RefundProductRelation;
        return { id: p.id, name: p.name, slug: p.slug, price: p.price, currency: p.currency };
      })() : null,
      transaction: refundRequest.transaction ? (() => {
        const t = refundRequest.transaction as unknown as RefundTransactionRelation;
        return { id: t.id, customer_email: t.customer_email, amount: t.amount, currency: t.currency, status: t.status, stripe_payment_intent_id: t.stripe_payment_intent_id, created_at: t.created_at };
      })() : null,
    };

    return jsonResponse(successResponse(response), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}

/**
 * PATCH /api/v1/refund-requests/:id
 *
 * Approve or reject a refund request.
 *
 * Request body:
 * - action: 'approve' | 'reject' (required)
 * - admin_response: string (optional) - Response message to the customer
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const authResult = await authenticate(request, [API_SCOPES.REFUND_REQUESTS_WRITE]);
    const { id } = await params;

    // Validate ID format
    const idValidation = validateUUID(id);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid refund request ID format');
    }

    const adminClient = authResult.supabase;

    const body = await parseJsonBody<{
      action?: string;
      admin_response?: string;
    }>(request);

    const { action, admin_response } = body;

    // Validate action
    if (!action || !['approve', 'reject'].includes(action)) {
      return apiError(request, 'INVALID_INPUT', 'Action must be "approve" or "reject"');
    }

    // Validate admin_response length
    if (admin_response !== undefined && admin_response !== null) {
      if (typeof admin_response !== 'string' || admin_response.length > 2000) {
        return apiError(request, 'VALIDATION_ERROR', 'admin_response must be a string of 2000 characters or less');
      }
    }

    // Check refund request exists and is pending
    const { data: refundRequest, error: fetchError } = await adminClient
      .from('refund_requests')
      .select(`
        id,
        status,
        requested_amount,
        transaction_id,
        product_id,
        user_id
      `)
      .eq('id', id)
      .single();

    if (fetchError || !refundRequest) {
      return apiError(request, 'NOT_FOUND', 'Refund request not found');
    }

    if (!canProcessRefundRequest(refundRequest.status, action as 'approve' | 'reject')) {
      return apiError(
        request,
        'INVALID_INPUT',
        `Cannot ${action} refund request with status '${refundRequest.status}'.`
      );
    }

    // Get transaction details for Stripe refund
    const { data: transaction, error: txError } = await adminClient
      .from('payment_transactions')
      .select('id, stripe_payment_intent_id, amount, refunded_amount, currency, user_id, product_id, session_id, status, customer_email')
      .eq('id', refundRequest.transaction_id)
      .single();

    if (txError || !transaction) {
      return apiError(request, 'INTERNAL_ERROR', 'Transaction not found');
    }

    // An approval must be able to return money: approving an unpaid or cancelled order would leave an
    // "approved" request with nothing refunded (W365).
    if (action === 'approve' && !isRefundablePaymentStatus(transaction.status)) {
      return apiError(
        request,
        'CONFLICT',
        `Cannot approve a refund for a payment with status '${transaction.status}'.`,
        { reason: ['payment_not_refundable'] }
      );
    }

    // The refund amount always comes from the transaction, never from the request row.
    const refundAmount = remainingRefundableAmount(transaction);
    if (action === 'approve' && refundAmount <= 0) {
      return apiError(request, 'INVALID_INPUT', 'Transaction has no refundable amount left.');
    }

    const adminUserId = authResult.admin.userId;

    // Update refund request status
    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    const eventActor = { ...accessActor(authResult) };
    const { error: updateError } = await adminClient.rpc('decide_refund_request', {
      p_request_id: id, p_status: newStatus, p_admin_id: adminUserId, p_admin_response: admin_response || null, p_actor: eventActor,
    });

    if (updateError) {
      console.error('Error updating refund request:', updateError);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to update refund request');
    }

    // If approved, process the Stripe refund
    if (action === 'approve' && transaction.stripe_payment_intent_id) {
      try {
        const stripe = await getStripeServer();

        const stripeRefund = await stripe.refunds.create({
          payment_intent: transaction.stripe_payment_intent_id,
          amount: refundAmount,
          reason: 'requested_by_customer',
          metadata: {
            refund_request_id: id,
            refunded_by: adminUserId,
            ...(await stripeInstanceMetadata()),
          },
        });

        // Update the transaction status. Base totals on the actual Stripe refund amount
        // (not requested_amount) so the delta passed to computeRefundTax stays consistent
        // with totalRefunded — matches the other refund paths.
        const refundDelta = stripeRefund.amount ?? refundAmount;
        const totalRefunded = (transaction.refunded_amount || 0) + refundDelta;
        const isFullRefund = totalRefunded >= transaction.amount;
        const nextStatus = getPaymentRefundStatus(totalRefunded, transaction.amount);
        const refundedAt = new Date().toISOString();
        let revocationResult: Awaited<ReturnType<typeof revokeTransactionAccess>> | null = null;

        const { data: updatedRows } = await adminClient
          .from('payment_transactions')
          .update({
            refund_id: stripeRefund.id,
            refund_status: stripeRefund.status,
            refunded_amount: totalRefunded,
            status: nextStatus,
            refunded_at: refundedAt,
            refunded_by: adminUserId,
            refund_reason: admin_response || 'Customer request approved',
            updated_at: new Date().toISOString(),
          })
          .eq('id', transaction.id)
          .eq('refunded_amount', transaction.refunded_amount || 0)
          .select('id');

        // Revoke all product access on full refund (main + bumps, user + guest)
        if (isFullRefund) {
          const revocation = await revokeTransactionAccess(adminClient, {
            transactionId: transaction.id,
            userId: transaction.user_id,
            productId: transaction.product_id,
            sessionId: transaction.session_id,
          });
          revocationResult = revocation;

          if (revocation.warnings.length > 0) {
            console.error('[refund-request] Revocation warnings:', revocation.warnings);
          }
        }

        if (!updatedRows || updatedRows.length === 0) {
          console.error('[refund-request] Optimistic lock failed for transaction:', transaction.id);
          return jsonResponse(
            successResponse({
              id,
              status: 'approved',
              message: 'Refund processed in Stripe but database was modified concurrently. Verify transaction status manually.',
              stripe_refund_created: true,
              warning: 'concurrent_modification',
            }),
            request
          );
        }

        await emitRefundIssuedWebhook({
          supabaseClient: adminClient,
          transaction,
          stripeRefundId: stripeRefund.id,
          refundAmount: refundDelta,
          refundCurrency: stripeRefund.currency,
          refundReason: stripeRefund.reason || 'requested_by_customer',
          refundStatus: stripeRefund.status,
          previousRefundedAmount: transaction.refunded_amount || 0,
          totalRefunded,
          isFullRefund,
          statusBefore: transaction.status,
          statusAfter: nextStatus,
          refundedAt,
          initiatedByAdminId: adminUserId,
          refundRequestId: id,
          source: 'refund_request',
        });

        console.info('[refund-request] approved', buildRefundApprovalLog({
          refundRequestId: id,
          transactionId: transaction.id,
          paymentIntentId: transaction.stripe_payment_intent_id,
          productId: transaction.product_id,
          userId: transaction.user_id,
          sessionId: transaction.session_id,
          adminId: adminUserId,
          currency: transaction.currency,
          requestedAmount: refundRequest.requested_amount,
          transactionAmount: transaction.amount,
          refundedBefore: transaction.refunded_amount || 0,
          refundedAfter: totalRefunded,
          isFullRefund,
          stripeRefundId: stripeRefund.id,
          stripeRefundStatus: stripeRefund.status,
          revocation: revocationResult
            ? {
                mainProductRevoked: revocationResult.mainProductRevoked,
                mainGuestPurchaseRevoked: revocationResult.mainGuestRevoked,
                bumpProductsRevoked: revocationResult.bumpProductsRevoked,
                warnings: revocationResult.warnings,
              }
            : null,
        }));

        return jsonResponse(
          successResponse({
            id,
            status: 'approved',
            message: 'Refund processed successfully',
            stripe_refund_created: true,
          }),
          request
        );
      } catch (stripeError) {
        console.error('Stripe refund error:', stripeError);

        // Revert the request status since Stripe failed
        await adminClient.rpc('decide_refund_request', {
          p_request_id: id, p_status: 'pending', p_admin_id: adminUserId, p_admin_response: null, p_actor: eventActor,
        });

        return apiError(
          request,
          'INTERNAL_ERROR',
          'Failed to process refund with Stripe. Request has been reverted to pending.'
        );
      }
    }

    if (action === 'reject') {
      console.info('[refund-request] rejected', {
        event: 'refund_request_rejected',
        refund_request_id: id,
        transaction_id: transaction.id,
        payment_intent_id: transaction.stripe_payment_intent_id,
        product_id: transaction.product_id,
        user_id: transaction.user_id,
        session_id: transaction.session_id,
        admin_id: adminUserId,
        requested_amount: refundRequest.requested_amount,
        transaction_amount: transaction.amount,
        refunded_amount_before: transaction.refunded_amount || 0,
      });
    }

    // Return success for rejection or approval without Stripe
    return jsonResponse(
      successResponse({
        id,
        status: newStatus,
        message: action === 'approve'
          ? 'Refund request approved (no Stripe payment to refund)'
          : 'Refund request rejected',
      }),
      request
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
