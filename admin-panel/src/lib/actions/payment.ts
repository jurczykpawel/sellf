// lib/actions/payment.ts
// Secure Next.js 15 Server Actions for payment processing

'use server';

import { revalidatePath } from 'next/cache';
import { getStripeServer } from '@/lib/stripe/server';
import { stripeInstanceMetadata } from '@/lib/stripe/instance-marker';
import { revokeTransactionAccess } from '@/lib/services/access-revocation';
import { emitRefundIssuedWebhook, refundInitiatorMetadata } from '@/lib/services/refund-webhook-payload';
import { getPaymentRefundStatus, supportsStripeRefund, REFUNDABLE_PAYMENT_STATUSES } from '@/lib/refunds/payment-status';
import { remainingRefundableAmount } from '@/lib/refunds/flow';
import { withAdminClient } from '@/lib/actions/admin-auth';
import type {
  RefundRequest,
  RefundResponse
} from '@/types/payment';

/**
 * Process refund - Admin only Server Action
 */
export async function processRefund(data: RefundRequest): Promise<RefundResponse> {
  const authResult = await withAdminClient(async ({ user, dataClient }) => {
    // Get transaction details (schema-scoped — seller admins see their own transactions)
    const { data: transaction, error: transactionError } = await dataClient
      .from('payment_transactions')
      .select('*')
      .eq('id', data.transactionId)
      .in('status', REFUNDABLE_PAYMENT_STATUSES)
      .single();

    if (transactionError || !transaction) {
      return { success: false, error: 'Transaction not found or already refunded' };
    }

    if (!supportsStripeRefund(transaction)) {
      return { success: false, error: 'Bank transfer refunds must be handled outside Sellf' };
    }

    // Calculate refund amount (amounts in DB are already in cents)
    const refundAmount = data.amount ?? remainingRefundableAmount(transaction);
    const alreadyRefunded = transaction.refunded_amount || 0;

    if (refundAmount > (transaction.amount - alreadyRefunded)) {
      return { success: false, error: 'Refund amount exceeds available amount' };
    }

    if (!transaction.stripe_payment_intent_id) {
      return { success: false, error: 'Transaction has no Stripe payment intent' };
    }

    let stripe;
    try {
      stripe = await getStripeServer();
    } catch {
      return { success: false, error: 'Payment system unavailable' };
    }

    // Create refund in Stripe (amount is already in cents)
    const refund = await stripe.refunds.create({
      payment_intent: transaction.stripe_payment_intent_id,
      amount: refundAmount,
      reason: (data.reason as 'duplicate' | 'fraudulent' | 'requested_by_customer') || 'requested_by_customer',
      metadata: {
        ...refundInitiatorMetadata('admin', user.id),
        original_transaction_id: transaction.id,
        ...(await stripeInstanceMetadata()),
      },
    });

    // Update transaction in database
    const totalRefunded = alreadyRefunded + (refund.amount ?? refundAmount);
    const isFullRefund = totalRefunded >= transaction.amount;
    const refundedAt = new Date().toISOString();

    const { data: updatedRows, error: updateError } = await dataClient
      .from('payment_transactions')
      .update({
        refunded_amount: totalRefunded,
        status: getPaymentRefundStatus(totalRefunded, transaction.amount),
        refunded_at: refundedAt,
        refunded_by: user.id,
        refund_id: refund.id,
        refund_status: refund.status,
        refund_reason: data.reason,
        updated_at: new Date().toISOString(),
      })
      .eq('id', data.transactionId)
      .eq('refunded_amount', alreadyRefunded)
      .select('id');

    if (updateError) {
      console.error('[processRefund] DB update failed after Stripe refund:', updateError);
    }

    // Revoke all product access on full refund (main + bumps, user + guest)
    // Always attempt revocation after Stripe refund succeeds — even if DB update failed
    if (isFullRefund) {
      try {
        const revocation = await revokeTransactionAccess(dataClient, {
          transactionId: transaction.id,
          userId: transaction.user_id,
          productId: transaction.product_id,
          sessionId: transaction.session_id,
        });

        if (revocation.warnings.length > 0) {
          console.error('[processRefund] Revocation warnings:', revocation.warnings);
        }
      } catch (revocationError) {
        console.error('[processRefund] Access revocation failed after Stripe refund:', revocationError);
      }
    }

    if (!updatedRows || updatedRows.length === 0) {
      return {
        success: true,
        data: {
          refundId: refund.id,
          amount: refund.amount ?? refundAmount,
          message: 'Refund processed in Stripe but DB update failed (concurrent modification). Verify transaction status manually.',
        },
      };
    }

    // Notify integrations (refund.issued + VAT breakdown for credit notes) — same as the
    // other refund paths. Only when OUR DB update won (updatedRows present), so the later
    // charge.refunded webhook sees no delta and won't double-emit. emit is fire-and-forget.
    await emitRefundIssuedWebhook({
      supabaseClient: dataClient,
      transaction,
      stripeRefundId: refund.id,
      refundAmount: refund.amount ?? refundAmount,
      refundCurrency: refund.currency,
      refundReason: refund.reason || data.reason || null,
      refundStatus: refund.status,
      previousRefundedAmount: alreadyRefunded,
      totalRefunded,
      isFullRefund,
      statusBefore: transaction.status,
      statusAfter: getPaymentRefundStatus(totalRefunded, transaction.amount),
      refundedAt,
      initiatedByAdminId: user.id,
      source: 'admin',
    });

    // Revalidate admin pages
    revalidatePath('/dashboard/payments');
    revalidatePath('/dashboard/transactions');

    return {
      success: true,
      data: {
        refundId: refund.id,
        amount: refund.amount ?? refundAmount,
        message: isFullRefund ? 'Full refund processed' : 'Partial refund processed',
      },
    };
  }, { mutating: true });

  // Map ActionResponse to RefundResponse
  if (!authResult.success) {
    return {
      success: false,
      message: authResult.error || 'Authentication failed',
    };
  }

  return {
    success: true,
    refundId: authResult.data?.refundId,
    amount: authResult.data?.amount,
    message: authResult.data?.message || 'Refund processed',
  };
}
