/**
 * Payments API v1 - Refund Payment
 *
 * POST /api/v1/payments/:id/refund - Process a refund for a payment
 */

import { NextRequest } from 'next/server';
import {
  handleCorsPreFlight,
  jsonResponse,
  apiError,
  authenticate,
  handleApiError,
  successResponse,
  parseJsonBody,
  ApiValidationError,
  API_SCOPES,
} from '@/lib/api';
import { createPlatformClient } from '@/lib/supabase/admin';
import { validateUUID } from '@/lib/validations/product';
import { RATE_LIMITS } from '@/lib/rate-limiting';
import { accessActor } from '@/lib/services/business-events';
import { issueRefund, isValidIdempotencyKey, STRIPE_REFUND_REASONS } from '@/lib/refunds/issue';
import { unconfirmedRefundAnswer } from '@/lib/refunds/confirmation';
import type { IssueRefundResult, StripeRefundReason } from '@/lib/refunds/issue';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

/**
 * POST /api/v1/payments/:id/refund
 *
 * Process a full or partial refund for a payment transaction.
 *
 * Request body:
 * - amount: number (optional) - Refund amount in cents. If not provided, full refund.
 * - reason: 'duplicate' | 'fraudulent' | 'requested_by_customer' (optional)
 * - bank_transfer_sent: true (bank transfer payments) - the money was sent back from the bank;
 *   Sellf records the refund. Without it such a payment is refused.
 *
 * Header Idempotency-Key (optional): a repeat with the same key returns the first refund.
 * Without it, the same request repeated within 10 minutes returns the refund it made.
 *
 * Returns:
 * - refund details (Stripe refund ID, or the Sellf ID of a bank transfer refund)
 *
 * @see src/lib/refunds/issue.ts
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.PAYMENTS_REFUND]);
    const { id } = await params;

    // Only a refund that is made takes a slot of the admin's 10/h refund limit (issueRefund).
    const idValidation = validateUUID(id);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid payment ID format');
    }

    // A retried request with the same key returns the first refund instead of a second one.
    const idempotencyKey = request.headers.get('Idempotency-Key');
    if (idempotencyKey !== null && !isValidIdempotencyKey(idempotencyKey)) {
      return apiError(request, 'INVALID_INPUT', 'Idempotency-Key must be 1-255 printable ASCII characters');
    }

    // An empty body means a full refund; a body that is not a JSON object is refused (W403).
    let body: { amount?: unknown; reason?: string; bank_transfer_sent?: unknown };
    try {
      body = await parseJsonBody(request, { allowEmpty: true });
    } catch (error) {
      if (error instanceof ApiValidationError) return apiError(request, 'INVALID_INPUT', error.message);
      throw error;
    }

    const { amount, reason, bank_transfer_sent } = body;

    if (amount !== undefined && amount !== null) {
      if (typeof amount !== 'number' || !Number.isFinite(amount)) {
        return apiError(request, 'INVALID_INPUT', 'Refund amount must be a number');
      }
      if (!Number.isInteger(amount) || amount <= 0) {
        return apiError(request, 'INVALID_INPUT', 'Refund amount must be a positive integer (in cents)');
      }
      const MAX_REFUND_AMOUNT = 99999999;
      if (amount > MAX_REFUND_AMOUNT) {
        return apiError(request, 'INVALID_INPUT', `Refund amount cannot exceed ${MAX_REFUND_AMOUNT} cents`);
      }
    }

    if (reason && !(STRIPE_REFUND_REASONS as readonly string[]).includes(reason)) {
      return apiError(
        request,
        'INVALID_INPUT',
        `Invalid refund reason. Valid values: ${STRIPE_REFUND_REASONS.join(', ')}`
      );
    }
    if (bank_transfer_sent !== undefined && typeof bank_transfer_sent !== 'boolean') {
      return apiError(request, 'INVALID_INPUT', 'bank_transfer_sent must be a boolean');
    }

    const result = await issueRefund({
      db: auth.supabase,
      transactionId: id,
      amount: typeof amount === 'number' ? amount : null,
      reason: (reason as StripeRefundReason | undefined) ?? null,
      source: 'api',
      adminId: auth.admin.userId,
      actor: accessActor(auth),
      idempotencyKey,
      bankTransferSent: bank_transfer_sent === true,
      // Prevents abuse; counts refunds made, not replays or refusals.
      limitNewRefunds: RATE_LIMITS.ADMIN_REFUND,
    });

    if (!result.ok) return refundErrorResponse(request, result);

    if (!result.recorded) {
      console.error('[refund] Order changed meanwhile for transaction:', id);
      return apiError(
        request,
        'CONFLICT',
        'Transaction was modified concurrently. The refund was processed in Stripe — please verify the transaction status.'
      );
    }

    if (!result.replayed) {
      // Log the refund action (admin_actions is in public schema)
      const platformClient = createPlatformClient();
      await platformClient.from('admin_actions').insert({
        admin_id: auth.admin.userId,
        action: 'refund_processed',
        target_type: 'payment_transaction',
        target_id: id,
        details: {
          refund_id: result.refund.id,
          method: result.method,
          amount: result.refund.amount,
          reason: reason || null,
          via_api: true,
          access_revocation_failed: result.accessRevocationFailed,
        },
        created_at: new Date().toISOString(),
      });
    }

    return jsonResponse(
      successResponse({
        payment_id: id,
        refund: { ...result.refund, method: result.method },
        payment_status: result.paymentStatus,
        total_refunded: result.totalRefunded,
        created_at: new Date().toISOString(),
        ...(result.replayed && { idempotent_replay: true }),
        ...(result.accessRevocationFailed && {
          warning: 'Refund processed but access revocation failed. Remove user access manually.',
        }),
        ...(result.subscriptionCancelFailed && {
          subscription_warning: 'Refund processed but subscription cancellation scheduling failed. Cancel the Stripe subscription manually.',
        }),
      }),
      request
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

/** API answer for a refund the shared operation refused. */
function refundErrorResponse(request: NextRequest, result: Extract<IssueRefundResult, { ok: false }>) {
  switch (result.error) {
    case 'invalid_amount':
      return apiError(request, 'INVALID_INPUT', 'Refund amount must be a positive integer (in cents)');
    case 'not_found':
      return apiError(request, 'NOT_FOUND', 'Payment not found');
    case 'not_refundable':
      if (result.status === 'refunded') return apiError(request, 'INVALID_INPUT', 'Payment is already refunded', { reason: ['already_refunded'] });
      return apiError(request, 'INVALID_INPUT', 'Only completed or partially refunded payments can be refunded');
    case 'no_payment_intent':
      return apiError(request, 'INVALID_INPUT', 'Payment does not have a Stripe payment intent');
    case 'exceeds_remaining':
      return apiError(request, 'INVALID_INPUT', `Refund amount exceeds refundable amount (${result.remaining ?? 0})`);
    case 'transfer_not_confirmed':
    case 'external_refund_not_confirmed': {
      const { reason, message } = unconfirmedRefundAnswer(result.error, 'repeat the request with bank_transfer_sent: true');
      return apiError(request, 'INVALID_INPUT', message, { reason: [reason] });
    }
    case 'idempotency_conflict':
      return apiError(request, 'CONFLICT', 'This Idempotency-Key was already used for a different refund.', { reason: ['idempotency_key_reused'] });
    case 'request_in_progress':
      return apiError(request, 'CONFLICT', 'The first request with this Idempotency-Key is still in progress; repeat it in a moment.', { reason: ['request_in_progress'] });
    case 'rate_limited': {
      const limited = apiError(request, 'RATE_LIMITED', `Rate limit exceeded. Maximum ${RATE_LIMITS.ADMIN_REFUND.maxRequests} refunds per hour.`);
      limited.headers.set('Retry-After', String(result.retryAfterSeconds ?? RATE_LIMITS.ADMIN_REFUND.windowMinutes * 60));
      return limited;
    }
    case 'outcome_unknown':
      return apiError(request, 'INTERNAL_ERROR', 'Stripe did not confirm the refund; check the payment before refunding again.', { reason: ['refund_outcome_unknown'] });
    case 'payment_system_unavailable':
      return apiError(request, 'SERVICE_UNAVAILABLE', 'Payment system unavailable');
    default:
      return apiError(request, 'INVALID_INPUT', 'Refund processing failed');
  }
}
