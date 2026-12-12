// app/api/admin/payments/refund/route.ts
// API endpoint for processing payment refunds

import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getStripeServer } from '@/lib/stripe/server';
import { stripeInstanceMetadata } from '@/lib/stripe/instance-marker';
import { createAdminClient } from "@/lib/supabase/admin";

import { requireAdminApiWithRequest } from '@/lib/auth-server';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limiting';
import { revokeTransactionAccess } from '@/lib/services/access-revocation';
import { emitRefundIssuedWebhook, refundInitiatorMetadata } from '@/lib/services/refund-webhook-payload';
import { remainingRefundableAmount } from '@/lib/refunds/flow';
import { getPaymentRefundStatus, supportsStripeRefund, isRefundablePaymentStatus } from '@/lib/refunds/payment-status';
import { scheduleSubscriptionCancelAfterFullRefund } from '@/lib/services/subscription-refund-cancel';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';

export async function POST(request: NextRequest) {
  try {
    // SECURITY: Authenticate before initializing service client
    const { user } = await requireAdminApiWithRequest(request);

    const { transactionId, amount, reason } = await readJsonBody<{
      transactionId?: string;
      amount?: number;
      reason?: string;
    }>(request);

    // Validate body BEFORE consuming rate-limit budget so a bad payload
    // can't burn the admin's 10/h refund quota.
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

    const VALID_REFUND_REASONS: Stripe.RefundCreateParams.Reason[] = [
      'duplicate', 'fraudulent', 'requested_by_customer',
    ];
    if (reason && !VALID_REFUND_REASONS.includes(reason)) {
      return NextResponse.json(
        { error: `Invalid refund reason. Must be one of: ${VALID_REFUND_REASONS.join(', ')}` },
        { status: 400 }
      );
    }

    // Use admin client for public data operations
    const supabase = createAdminClient();

    // SECURITY: Rate limit refund operations (prevents abuse of compromised admin accounts)
    const rateLimitOk = await checkRateLimit(
      RATE_LIMITS.ADMIN_REFUND.actionType,
      RATE_LIMITS.ADMIN_REFUND.maxRequests,
      RATE_LIMITS.ADMIN_REFUND.windowMinutes,
      user.id
    );

    if (!rateLimitOk) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 10 refunds per hour.' },
        { status: 429 }
      );
    }

    // Get transaction details from database
    const { data: transaction, error: transactionError } = await supabase
      .from('payment_transactions')
      .select('*')
      .eq('id', transactionId)
      .single();

    if (transactionError || !transaction) {
      return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
    }

    if (!supportsStripeRefund(transaction)) {
      return NextResponse.json({ error: 'Bank transfer refunds must be handled outside Sellf' }, { status: 400 });
    }

    if (!isRefundablePaymentStatus(transaction.status)) {
      return NextResponse.json(
        { error: 'Only completed or partially refunded transactions can be refunded' },
        { status: 400 }
      );
    }

    const refundAmount = amount == null ? remainingRefundableAmount(transaction) : Number(amount);

    const alreadyRefunded = transaction.refunded_amount || 0;
    const maxRefundable = transaction.amount - alreadyRefunded;

    if (refundAmount > maxRefundable) {
      return NextResponse.json(
        { error: `Refund amount (${refundAmount}) exceeds refundable amount (${maxRefundable})` },
        { status: 400 }
      );
    }

    // Process refund through Stripe
    // SECURITY: Use payment intent from DB, not client-supplied value
    const refundData: Stripe.RefundCreateParams = {
      metadata: { ...refundInitiatorMetadata('admin', user.id), ...(await stripeInstanceMetadata()) },
      payment_intent: transaction.stripe_payment_intent_id ?? undefined,
    };

    if (amount) {
      refundData.amount = refundAmount;
    }

    if (reason) {
      refundData.reason = reason;
    }

    const stripe = await getStripeServer();
    const refund = await stripe.refunds.create(refundData);

    // Determine if this is a full or partial refund
    const totalRefunded = alreadyRefunded + (refund.amount ?? refundAmount);
    const isFullRefund = totalRefunded >= transaction.amount;
    const nextStatus = getPaymentRefundStatus(totalRefunded, transaction.amount);
    const refundedAt = new Date().toISOString();

    // Update transaction status in database (optimistic lock on refunded_amount)
    const { data: updated, error: updateError } = await supabase
      .from('payment_transactions')
      .update({
        status: nextStatus,
        refund_id: refund.id,
        refund_status: refund.status,
        refunded_amount: totalRefunded,
        refunded_at: refundedAt,
        refunded_by: user.id,
        refund_reason: reason || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', transactionId)
      .eq('refunded_amount', alreadyRefunded)
      .select('id');

    const dbUpdateFailed = updateError || !updated || updated.length === 0;

    // Revoke all product access on full refund (main + bumps, user + guest) before
    // receivers hear about it. Always attempt even if DB update failed — Stripe refund already issued.
    let accessRevocationFailed = false;
    if (isFullRefund) {
      const revocation = await revokeTransactionAccess(supabase, {
        transactionId: transaction.id,
        userId: transaction.user_id,
        productId: transaction.product_id,
        sessionId: transaction.session_id,
      });
      if (!revocation.success) {
        accessRevocationFailed = true;
        console.error('[admin-refund] Revocation warnings:', revocation.warnings);
      }
    }

    if (dbUpdateFailed) {
      console.error('Error updating transaction (concurrent refund?):', updateError);
    } else {
      await emitRefundIssuedWebhook({
        supabaseClient: supabase,
        transaction,
        stripeRefundId: refund.id,
        refundAmount: refund.amount ?? refundAmount,
        refundCurrency: refund.currency,
        refundReason: refund.reason || reason || null,
        refundStatus: refund.status,
        previousRefundedAmount: alreadyRefunded,
        totalRefunded,
        isFullRefund,
        statusBefore: transaction.status,
        statusAfter: nextStatus,
        refundedAt,
        initiatedByAdminId: user.id,
        source: 'admin',
      });
    }

    let subscriptionCancelFailed = false;

    if (isFullRefund) {
      const cancelResult = await scheduleSubscriptionCancelAfterFullRefund({
        supabase,
        stripe,
        transaction,
      });
      if (!cancelResult.ok) {
        subscriptionCancelFailed = true;
        console.error('[admin-refund] Subscription cancel scheduling failed:', cancelResult.reason);
      }
    }

    console.log(`[admin-refund] Refund processed by ${user.id}: txn=${transactionId} refund=${refund.id} amount=${refund.amount}`);

    if (dbUpdateFailed) {
      return NextResponse.json({
        success: true,
        refund: {
          id: refund.id,
          amount: refund.amount,
          status: refund.status,
        },
        warning: 'Refund processed but database update failed (concurrent modification). Verify transaction status manually.',
      }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      refund: {
        id: refund.id,
        amount: refund.amount,
        status: refund.status,
      },
      ...(accessRevocationFailed && {
        warning: 'Refund processed but access revocation failed. Remove user access manually.',
      }),
      ...(subscriptionCancelFailed && {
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
    if (error instanceof Stripe.errors.StripeError) {
      console.error('Stripe error during refund:', error);
      return NextResponse.json(
        { error: 'Refund processing failed' },
        { status: 400 }
      );
    }
    console.error('Refund processing error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
