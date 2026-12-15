import { isRefundablePaymentStatus } from '@/lib/refunds/payment-status';

/** The seller's own note stored with a refund (panel refund dialog); payment_transactions.refund_reason holds 1000. */
export const REFUND_NOTE_MAX_LENGTH = 1000;

export const REFUND_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type RefundRequestStatus = typeof REFUND_REQUEST_STATUSES[number] | string | null;
export type RefundAdminAction = 'approve' | 'reject';

export interface CustomerRefundStateInput {
  status: string;
  refund_request_status: string | null;
  is_refundable: boolean;
  refund_eligible: boolean;
}

export type CustomerRefundAction =
  | { type: 'none' }
  | { type: 'request' }
  | { type: 'not_refundable' }
  | { type: 'period_expired' }
  | { type: 'pending' }
  | { type: 'approved' }
  | { type: 'rejected_contact' };

export function getCustomerRefundAction(purchase: CustomerRefundStateInput): CustomerRefundAction {
  // A disputed payment is settled through the card issuer, not by a refund request (QA4 AF-S1).
  if (purchase.status === 'refunded' || purchase.status === 'disputed') return { type: 'none' };
  if (purchase.refund_request_status === 'pending') return { type: 'pending' };
  if (purchase.refund_request_status === 'rejected') return { type: 'rejected_contact' };
  // Final: a transfer order is paid back outside Sellf, so its refunded amount may stay 0.
  if (purchase.refund_request_status === 'approved') return { type: 'approved' };
  if (!isRefundablePaymentStatus(purchase.status)) return { type: 'none' };
  if (!purchase.is_refundable) return { type: 'not_refundable' };
  if (!purchase.refund_eligible) return { type: 'period_expired' };
  return { type: 'request' };
}

export function getAdminRefundActions(status: RefundRequestStatus): RefundAdminAction[] {
  if (status === 'pending') return ['approve', 'reject'];
  if (status === 'rejected') return ['approve'];
  return [];
}

export function canProcessRefundRequest(status: RefundRequestStatus, action: RefundAdminAction): boolean {
  return getAdminRefundActions(status).includes(action);
}

/** Amount still refundable on a transaction (smallest currency unit). */
export function remainingRefundableAmount(transaction: { amount: number; refunded_amount: number | null }): number {
  return Math.max(0, Math.round(transaction.amount - (transaction.refunded_amount ?? 0)));
}

/**
 * What approving a refund request returns when the seller gives no amount: what the buyer asked for,
 * at most what is still refundable. A request for the whole order (or without an amount) returns the
 * rest. Only an amount the seller enters explicitly can be higher than the request.
 */
export function approvalRefundAmount(input: { requestedAmount: number | null; transactionAmount: number; remaining: number }): number {
  const requested = Math.round(Number(input.requestedAmount ?? 0));
  if (!Number.isFinite(requested) || requested <= 0 || requested >= input.transactionAmount) return input.remaining;
  return Math.min(requested, input.remaining);
}

export interface RefundApprovalLogInput {
  refundRequestId: string;
  transactionId: string;
  paymentIntentId: string | null;
  productId: string;
  userId: string | null;
  sessionId: string | null;
  adminId: string;
  currency: string;
  requestedAmount: number;
  transactionAmount: number;
  refundedBefore: number;
  refundedAfter: number;
  isFullRefund: boolean;
  stripeRefundId: string | null;
  stripeRefundStatus: string | null;
  revocation?: {
    mainProductRevoked: boolean;
    mainGuestPurchaseRevoked: boolean;
    bumpProductsRevoked: number;
    warnings: string[];
  } | null;
}

export function buildRefundApprovalLog(input: RefundApprovalLogInput) {
  return {
    event: 'refund_request_approved',
    refund_request_id: input.refundRequestId,
    transaction_id: input.transactionId,
    payment_intent_id: input.paymentIntentId,
    product_id: input.productId,
    user_id: input.userId,
    session_id: input.sessionId,
    admin_id: input.adminId,
    currency: input.currency,
    requested_amount: input.requestedAmount,
    transaction_amount: input.transactionAmount,
    refunded_amount_before: input.refundedBefore,
    refunded_amount_after: input.refundedAfter,
    is_full_refund: input.isFullRefund,
    stripe_refund_id: input.stripeRefundId,
    stripe_refund_status: input.stripeRefundStatus,
    revocation: input.revocation ?? null,
  };
}
