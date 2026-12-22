// lib/actions/payment.ts
// Secure Next.js 15 Server Actions for payment processing

'use server';

import { revalidatePath } from 'next/cache';
import { ISSUE_REFUND_ERRORS, issueRefund, isValidIdempotencyKey, STRIPE_REFUND_REASONS } from '@/lib/refunds/issue';
import { withAdminClient } from '@/lib/actions/admin-auth';
import { RATE_LIMITS } from '@/lib/rate-limiting';
import { REFUND_NOTE_MAX_LENGTH } from '@/lib/refunds/flow';
import type { StripeRefundReason } from '@/lib/refunds/issue';
import type {
  RefundRequest,
  RefundResponse
} from '@/types/payment';

/**
 * Process refund - Admin only Server Action
 * @see src/lib/refunds/issue.ts (one refund operation for every entry point)
 */
export async function processRefund(data: RefundRequest): Promise<RefundResponse> {
  let retryAfterSeconds: number | undefined;
  const authResult = await withAdminClient(async ({ user, dataClient }) => {
    const reason = STRIPE_REFUND_REASONS.find(candidate => candidate === data.reason) as StripeRefundReason | undefined;
    if (data.idempotencyKey !== undefined && !isValidIdempotencyKey(data.idempotencyKey)) {
      return { success: false, error: 'Invalid request' };
    }
    if (data.note !== undefined && (typeof data.note !== 'string' || data.note.length > REFUND_NOTE_MAX_LENGTH)) {
      return { success: false, error: 'Invalid request' };
    }
    const note = data.note?.trim() || null;
    const result = await issueRefund({
      db: dataClient,
      transactionId: data.transactionId,
      amount: data.amount ?? null,
      reason: reason ?? 'requested_by_customer',
      note,
      source: 'admin',
      adminId: user.id,
      actor: { type: 'user', id: user.id },
      idempotencyKey: data.idempotencyKey ?? null,
      bankTransferSent: data.bankTransferSent === true,
      limitNewRefunds: RATE_LIMITS.PANEL_REFUND,
    });
    // The panel names the refusal in its language from the code.
    if (!result.ok) {
      retryAfterSeconds = result.retryAfterSeconds;
      return { success: false, error: 'Refund refused', errorCode: result.error };
    }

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
      errorCode: ISSUE_REFUND_ERRORS.find(code => code === authResult.errorCode),
      ...(retryAfterSeconds ? { retryAfterMinutes: Math.ceil(retryAfterSeconds / 60) } : {}),
    };
  }

  return {
    success: true,
    refundId: authResult.data?.refundId,
    amount: authResult.data?.amount,
    message: authResult.data?.message || 'Refund processed',
  };
}
