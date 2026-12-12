/** Shared payment states used by refund processing and remaining-balance controls. */
export const REFUNDABLE_PAYMENT_STATUSES = ['completed', 'partially_refunded'] as const;

export function isRefundablePaymentStatus(status: string): boolean {
  return REFUNDABLE_PAYMENT_STATUSES.some(candidate => candidate === status);
}

export function getPaymentRefundStatus(refundedAmount: number, amount: number): 'completed' | 'partially_refunded' | 'refunded' {
  if (refundedAmount <= 0) return 'completed';
  return refundedAmount >= amount ? 'refunded' : 'partially_refunded';
}

/**
 * Stripe never moves a refund out of failed or canceled; succeeded can still become failed or
 * requires_action. A different status read for a refund recorded as final is a stale read.
 * @see supabase/migrations/20261118000000_release_2026_12_0.sql (observe_payment_refund)
 */
export function isStaleFinalRefundRead(recordedStatus: string | null | undefined, readStatus: string): boolean {
  return (recordedStatus === 'failed' || recordedStatus === 'canceled') && readStatus !== recordedStatus;
}

export type RefundMethod = 'stripe' | 'bank_transfer';

/**
 * How the money goes back: a Stripe refund, or a bank transfer the seller sends and confirms in Sellf.
 * Transfer orders paid online (quick pay) keep their provider but carry the Stripe payment.
 */
export function refundMethod(transaction: { payment_provider?: string | null; stripe_payment_intent_id?: string | null }): RefundMethod {
  return transaction.payment_provider === 'bank_transfer' && !transaction.stripe_payment_intent_id ? 'bank_transfer' : 'stripe';
}
