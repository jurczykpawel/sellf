import { providerKind } from '@/lib/payments/providers';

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
 * The order status a refund leaves. A dispute stays on the order until Stripe decides it, unless the whole
 * amount went back.
 */
export function getOrderStatusAfterRefund(currentStatus: string, refundedAmount: number, amount: number) {
  const next = getPaymentRefundStatus(refundedAmount, amount);
  return currentStatus === 'disputed' && next !== 'refunded' ? 'disputed' : next;
}

/**
 * Stripe never moves a refund out of failed or canceled; succeeded can still become failed or
 * requires_action. A different status read for a refund recorded as final is a stale read.
 * @see supabase/migrations/20261118000000_release_2026_12_0.sql (observe_payment_refund)
 */
export function isStaleFinalRefundRead(recordedStatus: string | null | undefined, readStatus: string): boolean {
  return (recordedStatus === 'failed' || recordedStatus === 'canceled') && readStatus !== recordedStatus;
}

export type RefundMethod = 'stripe' | 'bank_transfer' | 'external';

/**
 * How the money goes back: a Stripe refund; a bank transfer the seller sends and confirms in Sellf; or, for an
 * order paid outside Sellf (history import), a refund the seller made there and only records in Sellf.
 * Transfer orders paid online (quick pay) keep their provider but carry the Stripe payment.
 * Only a gateway payment, or a transfer paid through it, is refunded through Stripe. A row read without its
 * provider has the column default (stripe); a provider this code does not know is only recorded.
 */
export function refundMethod(transaction: { payment_provider?: string | null; stripe_payment_intent_id?: string | null }): RefundMethod {
  const kind = providerKind(transaction.payment_provider ?? 'stripe');
  if (kind === 'offline' && !transaction.stripe_payment_intent_id) return 'bank_transfer';
  if (kind === 'gateway' || kind === 'offline') return 'stripe';
  return 'external';
}

/** Whether Sellf only records the refund (the seller returned the money outside Sellf). */
export function isRecordedRefund(method: RefundMethod): boolean {
  return method !== 'stripe';
}
