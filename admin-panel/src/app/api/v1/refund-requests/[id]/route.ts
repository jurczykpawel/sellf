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
import { isRefundablePaymentStatus, refundMethod } from '@/lib/refunds/payment-status';
import { unconfirmedRefundAnswer, unconfirmedRefundError } from '@/lib/refunds/confirmation';
import { REFUND_REQUEST_STATUSES, approvalRefundAmount, buildRefundApprovalLog, canProcessRefundRequest, remainingRefundableAmount } from '@/lib/refunds/flow';
import { refundRequestForCaller } from '@/lib/refunds/api-transform';
import { issueRefund } from '@/lib/refunds/issue';
import { RATE_LIMITS } from '@/lib/rate-limiting';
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

    return jsonResponse(successResponse(refundRequestForCaller(response, auth.scopes)), request);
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
 * - amount: integer minor units (optional, approve) - default: the requested amount, at most the refundable rest
 * - bank_transfer_sent: true (approve of a bank transfer payment) - the money was sent back from the bank
 * - expected_status: status the caller last saw (optional) - refused with 409 request_not_open when it changed
 *
 * @see src/lib/refunds/issue.ts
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
      amount?: unknown;
      bank_transfer_sent?: unknown;
      expected_status?: unknown;
    }>(request);

    const { action, admin_response, amount, bank_transfer_sent, expected_status } = body;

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
    if (amount !== undefined && amount !== null
      && (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0)) {
      return apiError(request, 'INVALID_INPUT', 'amount must be a positive integer (minor units)');
    }
    if (bank_transfer_sent !== undefined && typeof bank_transfer_sent !== 'boolean') {
      return apiError(request, 'INVALID_INPUT', 'bank_transfer_sent must be a boolean');
    }
    if (expected_status !== undefined && !(typeof expected_status === 'string' && (REFUND_REQUEST_STATUSES as readonly string[]).includes(expected_status))) {
      return apiError(request, 'INVALID_INPUT', `expected_status must be one of: ${REFUND_REQUEST_STATUSES.join(', ')}`);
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

    // Another admin decided the request after the caller read it (e.g. a dialog left open).
    if (expected_status !== undefined && expected_status !== refundRequest.status) {
      return apiError(request, 'CONFLICT', `The refund request is now '${refundRequest.status}'.`, { reason: ['request_not_open'] });
    }

    if (!canProcessRefundRequest(refundRequest.status, action as 'approve' | 'reject')) {
      return apiError(
        request,
        'INVALID_INPUT',
        `Cannot ${action} refund request with status '${refundRequest.status}'.`,
        { reason: ['request_not_open'] }
      );
    }

    const { data: transaction, error: txError } = await adminClient
      .from('payment_transactions')
      .select('id, stripe_payment_intent_id, payment_provider, amount, refunded_amount, currency, user_id, product_id, session_id, status')
      .eq('id', refundRequest.transaction_id)
      .single();

    if (txError || !transaction) {
      return apiError(request, 'INTERNAL_ERROR', 'Transaction not found');
    }

    const adminUserId = authResult.admin.userId;
    const eventActor = { ...accessActor(authResult) };

    // Decides the request only while it still has the status read above.
    const decide = (status: 'approved' | 'rejected') => adminClient.rpc('decide_refund_request', {
      p_request_id: id, p_status: status, p_admin_id: adminUserId, p_admin_response: admin_response || null, p_actor: eventActor,
      p_expected_status: refundRequest.status!,
    });
    const alreadyDecided = () => apiError(request, 'CONFLICT', 'The refund request has already been decided.', { reason: ['request_not_open'] });

    if (action === 'reject') {
      const { data: decided, error: updateError } = await decide('rejected');
      if (updateError) {
        console.error('Error updating refund request:', updateError);
        return apiError(request, 'INTERNAL_ERROR', 'Failed to update refund request');
      }
      if (!decided?.length) return alreadyDecided();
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
      return jsonResponse(successResponse({ id, status: 'rejected', message: 'Refund request rejected' }), request);
    }

    // An approval must be able to return money: approving an unpaid or cancelled order would leave an
    // "approved" request with nothing refunded (W365).
    const remaining = remainingRefundableAmount(transaction);
    if (!isRefundablePaymentStatus(transaction.status) || remaining <= 0) {
      return apiError(
        request,
        'CONFLICT',
        `Cannot approve a refund for a payment with status '${transaction.status}'.`,
        { reason: ['payment_not_refundable'] }
      );
    }
    if (typeof amount === 'number' && amount > remaining) {
      return apiError(request, 'INVALID_INPUT', `amount exceeds the refundable amount (${remaining})`,
        { reason: ['amount_exceeds_refundable'] });
    }

    // A bank transfer, or a payment made outside Sellf, is refunded by the seller; Sellf records it once confirmed (W389).
    const method = refundMethod(transaction);
    if (method !== 'stripe' && bank_transfer_sent !== true) {
      const { reason, message } = unconfirmedRefundAnswer(unconfirmedRefundError(method), 'approve with bank_transfer_sent: true');
      return apiError(request, 'INVALID_INPUT', message, { reason: [reason] });
    }

    // Stripe: the request is approved first and reopened when no refund was made. A bank transfer
    // refund approves the request in the same transaction that records it.
    let decidedAt: string | null = null;
    if (method === 'stripe') {
      const { data: decided, error: updateError } = await decide('approved');
      if (updateError) {
        console.error('Error updating refund request:', updateError);
        return apiError(request, 'INTERNAL_ERROR', 'Failed to update refund request');
      }
      if (!decided?.length) return alreadyDecided();
      decidedAt = decided[0].processed_at;
    }

    // The seller's amount when given; otherwise what the buyer asked for (never more), or the rest.
    const refundAmount = typeof amount === 'number'
      ? amount
      : approvalRefundAmount({ requestedAmount: refundRequest.requested_amount, transactionAmount: transaction.amount, remaining });
    const result = await issueRefund({
      db: adminClient,
      transactionId: transaction.id,
      amount: refundAmount,
      reason: 'requested_by_customer',
      note: admin_response || 'Customer request approved',
      source: 'refund_request',
      adminId: adminUserId,
      actor: eventActor,
      refundRequestId: id,
      refundRequestStatus: refundRequest.status!,
      bankTransferSent: bank_transfer_sent === true,
      // The panel (signed-in admin) and an API key each keep their own hourly refund limit.
      limitNewRefunds: authResult.method === 'session' ? RATE_LIMITS.PANEL_REFUND : RATE_LIMITS.ADMIN_REFUND,
    });

    // The same approval is still refunding through Stripe: it may yet return the money, so the request
    // stays approved and that first request finishes it.
    if (!result.ok && result.error === 'request_in_progress') {
      return apiError(request, 'CONFLICT', 'The refund of this request is still in progress; repeat the request in a moment.',
        { reason: ['request_in_progress'] });
    }
    // Stripe may have taken the refund: reopening the request could pay the buyer twice.
    if (!result.ok && result.error === 'outcome_unknown') {
      return apiError(request, 'INTERNAL_ERROR', 'Stripe did not confirm the refund. The request stays approved; check the payment before refunding again.',
        { reason: ['refund_outcome_unknown'] });
    }
    if (!result.ok) {
      if (result.refundExists) {
        return apiError(request, 'CONFLICT', 'This request already has a refund; it stays approved.', { reason: ['request_not_open'] });
      }
      if (method === 'stripe') {
        // Undoes this approval only: no refund was made for it.
        await adminClient.rpc('decide_refund_request', {
          p_request_id: id, p_status: 'pending', p_admin_id: adminUserId, p_admin_response: '', p_actor: eventActor,
          p_expected_status: 'approved', p_decided_at: decidedAt!,
        });
      }
      if (result.error === 'rate_limited') {
        const limited = apiError(request, 'RATE_LIMITED', 'Too many refunds in the last hour; the request stays pending.', { reason: ['rate_limited'] });
        limited.headers.set('Retry-After', String(result.retryAfterSeconds ?? RATE_LIMITS.ADMIN_REFUND.windowMinutes * 60));
        return limited;
      }
      // Another refund or decision landed between the checks above and the refund: name what changed.
      if (result.error === 'exceeds_remaining') {
        return apiError(request, 'CONFLICT', 'Less is left to refund than when the request was read.', { reason: ['amount_exceeds_refundable'] });
      }
      if (result.error === 'request_not_open') return alreadyDecided();
      if (result.error === 'not_refundable') {
        return apiError(request, 'CONFLICT', 'The payment cannot be refunded in its current state.', { reason: ['payment_not_refundable'] });
      }
      return apiError(
        request,
        'INTERNAL_ERROR',
        method === 'stripe'
          ? 'Failed to process refund with Stripe. Request has been reverted to pending.'
          : 'Failed to record the bank transfer refund.'
      );
    }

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
      refundedAfter: result.totalRefunded,
      isFullRefund: result.paymentStatus === 'refunded',
      stripeRefundId: result.method === 'stripe' ? result.refund.id : null,
      stripeRefundStatus: result.method === 'stripe' ? result.refund.status : null,
    }));

    if (!result.recorded) {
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

    return jsonResponse(
      successResponse({
        id,
        status: 'approved',
        message: result.method === 'stripe' ? 'Refund processed successfully' : 'Bank transfer refund recorded',
        refund_method: result.method,
        refund_id: result.refund.id,
        refunded_amount: result.refund.amount,
        stripe_refund_created: result.method === 'stripe',
      }),
      request
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
