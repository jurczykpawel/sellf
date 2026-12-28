// app/api/admin/payments/refund/route.ts
// API endpoint for processing payment refunds
// @see src/lib/refunds/issue.ts (one refund operation for every entry point)

import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from "@/lib/supabase/admin";

import { requireAdminApiWithRequest } from '@/lib/auth-server';
import { RATE_LIMITS } from '@/lib/rate-limiting';
import { issueRefund, isValidIdempotencyKey, STRIPE_REFUND_REASONS } from '@/lib/refunds/issue';
import { unconfirmedRefundAnswer } from '@/lib/refunds/confirmation';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import type { IssueRefundError, StripeRefundReason } from '@/lib/refunds/issue';

export async function POST(request: NextRequest) {
  try {
    // SECURITY: Authenticate before initializing service client
    const { user } = await requireAdminApiWithRequest(request);

    const { transactionId, amount, reason, bankTransferSent } = await readJsonBody<{
      transactionId?: string;
      amount?: number;
      reason?: StripeRefundReason;
      bankTransferSent?: boolean;
    }>(request);
    const idempotencyKey = request.headers.get('Idempotency-Key');
    if (idempotencyKey !== null && !isValidIdempotencyKey(idempotencyKey)) {
      return NextResponse.json({ error: 'Idempotency-Key must be 1-255 printable ASCII characters' }, { status: 400 });
    }

    // Validate body BEFORE consuming rate-limit budget so a bad payload
    // can't burn the admin's hourly refund quota.
    if (!transactionId) {
      return NextResponse.json(
        { error: 'Transaction ID is required' },
        { status: 400 }
      );
    }

    const MAX_REFUND_AMOUNT = 99999999; // Same as DB constraint (~$999,999.99)
    if (amount !== undefined && amount !== null) {
      const candidate = Number(amount);
      if (!Number.isInteger(candidate) || candidate <= 0) {
        return NextResponse.json(
          { error: 'Refund amount must be a positive integer (in cents)' },
          { status: 400 }
        );
      }
      if (candidate > MAX_REFUND_AMOUNT) {
        return NextResponse.json(
          { error: `Refund amount cannot exceed ${MAX_REFUND_AMOUNT} cents` },
          { status: 400 }
        );
      }
    }

    if (reason && !STRIPE_REFUND_REASONS.includes(reason)) {
      return NextResponse.json(
        { error: `Invalid refund reason. Must be one of: ${STRIPE_REFUND_REASONS.join(', ')}` },
        { status: 400 }
      );
    }

    // Use admin client for public data operations
    const supabase = createAdminClient();

    const result = await issueRefund({
      db: supabase,
      transactionId,
      amount: amount == null ? null : Number(amount),
      reason: reason ?? null,
      source: 'admin',
      adminId: user.id,
      actor: { type: 'user', id: user.id },
      idempotencyKey,
      bankTransferSent: bankTransferSent === true,
      // An admin's session is the panel: its limit (API v1 keys keep ADMIN_REFUND). Prevents abuse of
      // compromised admin accounts; counts refunds made, not repeats or refusals.
      limitNewRefunds: RATE_LIMITS.PANEL_REFUND,
    });

    if (!result.ok) {
      const messages: Record<IssueRefundError, [string, number]> = {
        invalid_amount: ['Refund amount must be a positive integer (in cents)', 400],
        not_found: ['Transaction not found', 404],
        not_refundable: ['Only completed or partially refunded transactions can be refunded', 400],
        no_payment_intent: ['Transaction has no Stripe payment intent', 400],
        exceeds_remaining: [`Refund amount exceeds refundable amount (${result.remaining ?? 0})`, 400],
        transfer_not_confirmed: [unconfirmedRefundAnswer('transfer_not_confirmed', 'confirm with bankTransferSent').message, 400],
        external_refund_not_confirmed: [unconfirmedRefundAnswer('external_refund_not_confirmed', 'confirm with bankTransferSent').message, 400],
        idempotency_conflict: ['This Idempotency-Key was already used for a different refund', 409],
        request_in_progress: ['The same refund is still in progress; repeat the request in a moment', 409],
        rate_limited: [`Rate limit exceeded. Maximum ${RATE_LIMITS.PANEL_REFUND.maxRequests} refunds per hour.`, 429],
        request_not_open: ['Refund request is not open', 409],
        payment_system_unavailable: ['Payment system unavailable', 503],
        provider_failed: ['Refund processing failed', 400],
        outcome_unknown: ['Stripe did not confirm the refund; check the payment before refunding again', 502],
      };
      const [error, status] = messages[result.error];
      const headers = result.retryAfterSeconds ? { 'Retry-After': String(result.retryAfterSeconds) } : undefined;
      return NextResponse.json({ error, code: result.error }, { status, headers });
    }

    console.log(`[admin-refund] Refund processed by ${user.id}: txn=${transactionId} refund=${result.refund.id} amount=${result.refund.amount}`);

    const refund = { id: result.refund.id, amount: result.refund.amount, status: result.refund.status, method: result.method };
    if (!result.recorded) {
      return NextResponse.json({
        success: true,
        refund,
        warning: 'Refund processed but database update failed (concurrent modification). Verify transaction status manually.',
      }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      refund,
      ...(result.replayed && { replayed: true }),
      ...(result.accessRevocationFailed && {
        warning: 'Refund processed but access revocation failed. Remove user access manually.',
      }),
      ...(result.subscriptionCancelFailed && {
        subscription_warning: 'Refund processed but subscription cancellation scheduling failed. Cancel the Stripe subscription manually.',
      }),
    });

  } catch (error) {
    if (error instanceof ApiPayloadTooLargeError) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (error instanceof Error && error.message === 'Forbidden') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    console.error('Refund processing error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
