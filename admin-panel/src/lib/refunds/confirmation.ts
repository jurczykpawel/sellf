/**
 * A recorded refund (bank transfer, paid outside Sellf) waits for the seller to confirm the money went back.
 * One place says what to confirm for each method, so the API, the approval of a refund request, the admin
 * route and the panel name the same refusal.
 * @see src/lib/refunds/issue.ts
 */
import type { RefundMethod } from '@/lib/refunds/payment-status';

type RecordedMethod = Exclude<RefundMethod, 'stripe'>;

const UNCONFIRMED = {
  transfer_not_confirmed: {
    reason: 'bank_transfer_not_confirmed',
    paidHow: 'This payment was made by bank transfer: send the money back from your bank',
  },
  external_refund_not_confirmed: {
    reason: 'external_refund_not_confirmed',
    paidHow: 'This payment was made outside Sellf (imported history): return the money to the buyer the way they paid',
  },
} as const;

export type UnconfirmedRefundError = keyof typeof UNCONFIRMED;

export function unconfirmedRefundError(method: RecordedMethod): UnconfirmedRefundError {
  return method === 'external' ? 'external_refund_not_confirmed' : 'transfer_not_confirmed';
}

/** The API reason and instruction; `then` is the caller's next step, e.g. "repeat the request with bank_transfer_sent: true". */
export function unconfirmedRefundAnswer(error: UnconfirmedRefundError, then: string): { reason: string; message: string } {
  const { reason, paidHow } = UNCONFIRMED[error];
  return { reason, message: `${paidHow}, then ${then} to record the refund.` };
}
