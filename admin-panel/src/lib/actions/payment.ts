// lib/actions/payment.ts
// Secure Next.js 15 Server Actions for payment processing

'use server';

import { revalidatePath } from 'next/cache';
import { issueRefund, isValidIdempotencyKey, STRIPE_REFUND_REASONS } from '@/lib/refunds/issue';
import { withAdminClient } from '@/lib/actions/admin-auth';
import type { IssueRefundError, StripeRefundReason } from '@/lib/refunds/issue';
import type {
  RefundRequest,
  RefundResponse
} from '@/types/payment';

const REFUND_ERRORS: Record<IssueRefundError, string> = {
  invalid_amount: 'Refund amount must be a positive whole number in the smallest currency unit',
  not_found: 'Transaction not found or already refunded',
  not_refundable: 'Transaction not found or already refunded',
  no_payment_intent: 'Transaction has no Stripe payment intent',
  exceeds_remaining: 'Refund amount exceeds available amount',
  transfer_not_confirmed: 'Confirm that you sent the money back by bank transfer',
  idempotency_conflict: 'This refund was already submitted with a different amount',
  request_not_open: 'Refund request is not open',
  payment_system_unavailable: 'Payment system unavailable',
  provider_failed: 'Refund processing failed',
};

/**
 * Process refund - Admin only Server Action
 * @see src/lib/refunds/issue.ts (one refund operation for every entry point)
 */
export async function processRefund(data: RefundRequest): Promise<RefundResponse> {
  const authResult = await withAdminClient(async ({ user, dataClient }) => {
    const reason = STRIPE_REFUND_REASONS.find(candidate => candidate === data.reason) as StripeRefundReason | undefined;
    if (data.idempotencyKey !== undefined && !isValidIdempotencyKey(data.idempotencyKey)) {
      return { success: false, error: 'Invalid request' };
    }
    const result = await issueRefund({
      db: dataClient,
      transactionId: data.transactionId,
      amount: data.amount ?? null,
      reason: reason ?? 'requested_by_customer',
      source: 'admin',
      adminId: user.id,
      actor: { type: 'user', id: user.id },
      idempotencyKey: data.idempotencyKey ?? null,
      bankTransferSent: data.bankTransferSent === true,
    });
    if (!result.ok) return { success: false, error: REFUND_ERRORS[result.error] };

    revalidatePath('/dashboard/payments');
    revalidatePath('/dashboard/transactions');

    const isFullRefund = result.paymentStatus === 'refunded';
    return {
      success: true,
      data: {
        refundId: result.refund.id,
        amount: result.refund.amount,
        message: !result.recorded
          ? 'Refund processed in Stripe but DB update failed (concurrent modification). Verify transaction status manually.'
          : isFullRefund ? 'Full refund processed' : 'Partial refund processed',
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
