/**
 * Paid Stripe payments waiting for the administrator, stored in the admin-readable audit log (admin_actions):
 * - `product_deleted`: our paid payment for a product that no longer exists in this database. Nothing can be
 *   granted and redeliveries would never succeed, so it is recorded here (refund or manual access) and the
 *   webhook is acknowledged.
 * - every other reason, with an order: the order was completed at the amount and currency Stripe charged, but not
 *   exactly as it was priced, so the administrator keeps or refunds it (`orderNumber` opens it). Written by the
 *   completion RPC (`_record_payment_reconciliation`): `coupon_not_redeemed` (the coupon could no longer be counted,
 *   e.g. the per-person limit known only once Stripe collected the e-mail); for payments of this installation only:
 *   `price_changed` (promotion ended or price changed while paying), `bump_unavailable` (an order bump was deleted),
 *   `currency_changed` (product currency changed), `below_minimum` (pay-what-you-want minimum raised) and
 *   `order_mismatch` (the saved order differs from the charge; the saved order is granted).
 * - the same reasons without an order: the charge is below what the product or saved order requires and no earlier
 *   price explains it (or the currency differs), so nothing is granted automatically. The RPC rejects it with
 *   `reconciliation_reason`; the webhook records it here (`recordHeldPayment`) and Stripe keeps retrying.
 * One record per payment, enforced by the database (unique index on the payment id, shared by Checkout Session
 * and PaymentIntent deliveries); log retention keeps these records (migration 20261118000000_release_2026_11_1.sql).
 * @see src/app/api/webhooks/stripe/onetime-handlers.ts
 * @see src/components/admin/PaymentsReconciliationPanel.tsx
 */
import type { createAdminClient } from '@/lib/supabase/admin';

type Db = ReturnType<typeof createAdminClient>;

export const PAYMENT_RECONCILIATION_ACTION = 'stripe_payment_needs_reconciliation';
const TARGET_TYPE = 'stripe_payment';
const UNIQUE_VIOLATION = '23505';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReconciliationPayment {
  productId: string;
  sessionId: string | null;
  paymentIntentId: string | null;
  amount: number;
  currency: string;
  customerEmail: string;
  eventType: string;
}

export type PaymentReconciliationReason = 'product_deleted' | 'coupon_not_redeemed' | 'price_changed'
  | 'bump_unavailable' | 'currency_changed' | 'below_minimum' | 'order_mismatch';

export interface PaymentToReconcile {
  id: string;
  paymentId: string;
  sessionId: string | null;
  productId: string;
  amount: number;
  currency: string;
  customerEmail: string;
  reason: PaymentReconciliationReason;
  /** Completed order of the payment, null for a deleted product (deep link `?order=`). */
  orderNumber: number | null;
  recordedAt: string;
}

interface ReconciliationDetails {
  reason: PaymentReconciliationReason;
  order_number?: number | null;
  product_id: string;
  session_id: string | null;
  payment_intent_id: string | null;
  amount: number;
  currency: string;
  customer_email: string;
  event_type: string;
  severity: 'WARNING';
  context: 'payment_reconciliation';
}

const REASONS: ReadonlySet<string> = new Set<PaymentReconciliationReason>(['product_deleted', 'coupon_not_redeemed',
  'price_changed', 'bump_unavailable', 'currency_changed', 'below_minimum', 'order_mismatch']);

/** Records a paid payment that has no order (one record per payment). Returns false without a payment id. */
async function recordPaymentWithoutOrder(db: Db, payment: ReconciliationPayment, reason: PaymentReconciliationReason): Promise<boolean> {
  const targetId = payment.paymentIntentId ?? payment.sessionId;
  if (!targetId) return false;
  const details: ReconciliationDetails = {
    reason, product_id: payment.productId, session_id: payment.sessionId,
    payment_intent_id: payment.paymentIntentId, amount: payment.amount, currency: payment.currency,
    customer_email: payment.customerEmail, event_type: payment.eventType, severity: 'WARNING', context: 'payment_reconciliation',
  };
  const { error } = await db.from('admin_actions').insert({
    action: PAYMENT_RECONCILIATION_ACTION, target_type: TARGET_TYPE, target_id: targetId, details: { ...details },
  });
  // 23505: this payment is already recorded (redelivery, or the session and its PaymentIntent in parallel).
  if (error && error.code !== UNIQUE_VIOLATION) throw new Error('Reconciliation record unavailable');
  console.error('[stripe-webhook] PAYMENT_NEEDS_RECONCILIATION | payment=%s | product=%s | reason=%s | amount=%d %s',
    targetId, payment.productId, reason, payment.amount, payment.currency);
  return true;
}

/**
 * Returns the acknowledged result when the product is gone, or null when it still exists (an inactive
 * product keeps the normal handling). Throws when the database cannot be read or written.
 */
export async function reconcilePaymentForMissingProduct(
  db: Db, payment: ReconciliationPayment,
): Promise<{ processed: true; message: string } | null> {
  if (UUID.test(payment.productId)) {
    const { data, error } = await db.from('products').select('id').eq('id', payment.productId).maybeSingle();
    if (error) throw new Error('Product lookup unavailable');
    if (data) return null;
  }
  if (!await recordPaymentWithoutOrder(db, payment, 'product_deleted')) return null;
  return { processed: true, message: 'Paid for a deleted product; recorded for reconciliation' };
}

/**
 * Records a payment the completion RPC held (`reconciliation_reason`: charge below the price with no earlier price
 * explaining it). Nothing is granted; the caller still answers 500 so Stripe keeps retrying (a later delivery
 * completes normally once the charge matches again). Returns false when the rejection carries no such reason.
 */
export async function recordHeldPayment(db: Db, payment: ReconciliationPayment, reason: unknown): Promise<boolean> {
  if (typeof reason !== 'string' || !REASONS.has(reason) || reason === 'product_deleted') return false;
  return recordPaymentWithoutOrder(db, payment, reason as PaymentReconciliationReason);
}

export async function listPaymentsNeedingReconciliation(db: Db, limit = 100): Promise<PaymentToReconcile[]> {
  const { data, error } = await db.from('admin_actions').select('id, target_id, details, created_at')
    .eq('action', PAYMENT_RECONCILIATION_ACTION).order('created_at', { ascending: false }).limit(limit);
  if (error) throw new Error('Reconciliation records unavailable');
  return (data ?? []).map((row) => {
    const details = row.details as unknown as ReconciliationDetails;
    return {
      id: row.id, paymentId: row.target_id, sessionId: details.session_id, productId: details.product_id,
      amount: details.amount, currency: details.currency, customerEmail: details.customer_email,
      reason: details.reason, orderNumber: details.order_number ?? null, recordedAt: row.created_at,
    };
  });
}
