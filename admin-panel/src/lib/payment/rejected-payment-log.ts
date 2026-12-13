/**
 * One log line for a Stripe payment the completion RPC did not complete.
 * A completion for an order already refunded or disputed (error_kind 'final') is expected: Stripe
 * redelivers the event for days and a buyer may reopen the return page, so it is information.
 * Every other refusal stays an error for the administrator.
 * @see app/api/webhooks/stripe/retriable-events.ts (ORDER_ALREADY_SETTLED)
 * @see supabase/migrations/20261118000000_release_2026_12_0.sql (process_stripe_payment_completion_with_bump)
 */
import { redactEmail } from '@/lib/logger';

interface RejectedPayment {
  source: 'stripe-webhook' | 'verify-payment';
  /** `session=cs_…` or `pi=pi_…` */
  reference: string;
  productId: string;
  email: string;
  couponId: string | null | undefined;
  amount: number | null | undefined;
  result: { error?: unknown; error_kind?: unknown; status?: unknown } | null | undefined;
}

export function logRejectedPayment(payment: RejectedPayment): void {
  if (payment.result?.error_kind === 'final') {
    console.info('[%s] Payment for an order already %s; nothing to complete | %s | product=%s',
      payment.source, payment.result.status ?? 'settled', payment.reference, payment.productId);
    return;
  }
  console.error('[%s] PAYMENT_DB_REJECTED | %s | product=%s | email=%s | coupon_id=%s | amount=%d cents | reason=%s',
    payment.source, payment.reference, payment.productId, redactEmail(payment.email), payment.couponId ?? 'none',
    payment.amount, payment.result?.error ?? 'unknown');
}
