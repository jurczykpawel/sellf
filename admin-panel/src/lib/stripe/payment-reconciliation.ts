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
 * - renewal_access_changed: held in the completion transaction for review without granting a new period.
 * - the same reasons without an order: the charge is below what the product or saved order requires and no earlier
 *   price explains it (or the currency differs), so nothing is granted automatically. The RPC rejects it with
 *   `reconciliation_reason`; the webhook records it here (`recordHeldPayment`) and acknowledges the event: the
 *   decision is the seller's, Stripe does not retry. If a later completion (manual redelivery, buyer verification)
 *   saves the order, the completion RPC adds the order to this record.
 * A record without an order whose payment is fully refunded in Stripe is resolved (`resolution: 'refunded'`) and
 * leaves the list (`resolveRefundedPaymentWithoutOrder`). Any other record leaves the list when the administrator
 * marks it decided (`resolution: 'resolved'`, `resolved_by`; `markPaymentReconciliationResolved`, audited).
 * A dispute on a payment without an order is recorded on its record (`disputes`, `dispute_open`;
 * `recordHeldPaymentDispute`) before the webhook acknowledges it. While it is open the record stays listed (even when
 * resolved) and cannot be marked decided; a later completion applies it in the completion transaction (SQL
 * `_apply_held_payment_disputes`).
 * One record per payment, enforced by the database (unique index on the payment id, shared by Checkout Session
 * and PaymentIntent deliveries); log retention keeps these records (migration 20261118000000_release_2026_12_0.sql).
 * @see src/app/api/webhooks/stripe/onetime-handlers.ts
 * @see src/components/admin/PaymentsReconciliationPanel.tsx
 */
import { abandonPendingCheckoutSession } from '@/lib/stripe/checkout-expiration';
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
  | 'renewal_access_changed' | 'bump_unavailable' | 'currency_changed' | 'below_minimum' | 'order_mismatch';

export interface PaymentToReconcile {
  id: string;
  paymentId: string;
  sessionId: string | null;
  productId: string;
  /** Name of the product, null once the product is deleted. */
  productName: string | null;
  amount: number;
  currency: string;
  customerEmail: string;
  reason: PaymentReconciliationReason;
  /** Minor units returned in Stripe while the payment had no order. */
  refundedAmount: number;
  /** Completed order of the payment, null for a deleted product (deep link `?order=`). */
  orderNumber: number | null;
  recordedAt: string;
  /** Disputes Stripe reported while the payment had no order, oldest first. */
  disputes: RecordedDispute[];
  /** A recorded dispute is open and the payment has no order: wait for its outcome before deciding. */
  disputeOpen: boolean;
}

/** A dispute recorded on a payment without an order (amount in minor units; `created`, `event_created` ISO). */
export interface RecordedDispute {
  id: string;
  status: string;
  closed: boolean;
  amount: number;
  currency: string;
  reason: string;
  created: string;
  /** Time of the Stripe event this state came from: an older event never overwrites it. */
  event_created: string;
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
  resolution?: 'refunded' | 'resolved';
  resolved_at?: string;
  /** Minor units returned to the buyer (record_held_payment_refund). */
  refunded_amount?: number;
  /** Administrator who marked the payment decided. */
  resolved_by?: string;
}

/** Written only by record_held_payment_dispute (kept out of ReconciliationDetails, which this module writes). */
interface RecordedDisputes {
  disputes?: Record<string, RecordedDispute>;
  dispute_open?: boolean;
}

const REASONS: ReadonlySet<string> = new Set<PaymentReconciliationReason>(['product_deleted', 'coupon_not_redeemed',
  'renewal_access_changed', 'price_changed', 'bump_unavailable', 'currency_changed', 'below_minimum', 'order_mismatch']);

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
 * explaining it). Nothing is granted; once recorded (true) the caller acknowledges the event, so Stripe stops
 * retrying and the seller decides. Returns false when the rejection carries no such reason (the caller keeps the
 * retry); throws when the record cannot be written.
 */
export async function recordHeldPayment(db: Db, payment: ReconciliationPayment, reason: unknown): Promise<boolean> {
  if (typeof reason !== 'string' || !REASONS.has(reason) || reason === 'product_deleted') return false;
  return recordPaymentWithoutOrder(db, payment, reason as PaymentReconciliationReason);
}

/**
 * Records a dispute on a payment held for the administrator without an order (merged in the database, a closed
 * dispute is never reopened). True once recorded: the caller acknowledges the event, since there is nothing to
 * suspend and Stripe does not redeliver it; the record keeps the dispute visible and a later completion applies it
 * in its own transaction.
 * False when the payment has no such record. Throws when the database cannot be written.
 */
export async function recordHeldPaymentDispute(db: Db, paymentIntentId: string, dispute: RecordedDispute): Promise<boolean> {
  const { data, error } = await db.rpc('record_held_payment_dispute', { p_payment_id: paymentIntentId, p_dispute: { ...dispute } });
  if (error) throw new Error('Reconciliation record unavailable');
  return data === true;
}

/** Ids of the disputes recorded on this payment's reconciliation record (none without a record). Throws on a read error. */
export async function recordedHeldPaymentDisputes(db: Db, paymentIntentId: string): Promise<string[]> {
  const { data, error } = await db.from('admin_actions').select('details')
    .eq('action', PAYMENT_RECONCILIATION_ACTION).eq('target_id', paymentIntentId).maybeSingle();
  if (error) throw new Error('Reconciliation record unavailable');
  return Object.keys((data?.details as unknown as RecordedDisputes | undefined)?.disputes ?? {});
}

/**
 * A refund for a payment without an order (held, or for a deleted product): nothing was granted, so there is
 * nothing to revoke. Returns the result when such a record exists (the returned amount is written to it; a full
 * refund resolves it), or null when the payment has no record. Throws when the database cannot be read or written.
 */
export async function resolveRefundedPaymentWithoutOrder(
  db: Db, paymentIntentId: string, refunded: number, fullyRefunded: boolean,
): Promise<{ processed: boolean; message: string } | null> {
  const { data, error } = await db.from('admin_actions').select('details')
    .eq('action', PAYMENT_RECONCILIATION_ACTION).eq('target_id', paymentIntentId).maybeSingle();
  if (error) throw new Error('Reconciliation record unavailable');
  const details = data?.details as unknown as ReconciliationDetails | undefined;
  if (!data || !details || details.order_number != null) return null;
  const recorded = await db.rpc('record_held_payment_refund', { p_payment_id: paymentIntentId, p_refunded: refunded, p_full: fullyRefunded });
  if (recorded.error) throw new Error('Reconciliation record unavailable');
  // An order was saved meanwhile: Stripe redelivers and the refund goes to the order.
  if (!recorded.data) return { processed: false, message: 'Payment order saved meanwhile; retry required' };
  // The money is back, so the held renewal order stops blocking a new checkout.
  if (fullyRefunded && details.reason === 'renewal_access_changed' && details.session_id
    && !(await abandonPendingCheckoutSession(db, details.session_id)).success) throw new Error('Held order unavailable');
  return { processed: true, message: fullyRefunded ? 'Refunded payment without an order; reconciliation resolved'
    : 'Partial refund of a payment without an order recorded' };
}

/**
 * The administrator decided an awaiting payment (kept the order, refunded it, granted access manually): the record
 * keeps the decision, its time and who made it, and leaves the list; audit_log records the decision. Both are written
 * by one database call that merges the decision into the record. Returns false when there is no open record of this
 * kind with this id; throws when the database cannot be written.
 */
export async function markPaymentReconciliationResolved(db: Db, id: string, adminId: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const { data, error } = await db.rpc('resolve_payment_reconciliation', { p_id: id, p_admin: adminId });
  if (error) throw new Error('Reconciliation record unavailable');
  return data === true;
}

export async function listPaymentsNeedingReconciliation(db: Db, limit = 100): Promise<PaymentToReconcile[]> {
  const { data, error } = await db.from('admin_actions').select('id, target_id, details, created_at')
    .eq('action', PAYMENT_RECONCILIATION_ACTION)
    .or('details->>resolution.is.null,and(details->>dispute_open.eq.true,details->>order_number.is.null)')
    .order('created_at', { ascending: false }).limit(limit);
  if (error) throw new Error('Reconciliation records unavailable');
  const productIds = [...new Set((data ?? []).map(row => (row.details as unknown as ReconciliationDetails).product_id).filter(id => UUID.test(id)))];
  const products = productIds.length ? await db.from('products').select('id, name').in('id', productIds) : { data: [], error: null };
  if (products.error) throw new Error('Reconciliation records unavailable');
  const names = new Map((products.data ?? []).map(product => [product.id, product.name]));
  return (data ?? []).map((row) => {
    const details = row.details as unknown as ReconciliationDetails & RecordedDisputes;
    return {
      id: row.id, paymentId: row.target_id, sessionId: details.session_id, productId: details.product_id,
      productName: names.get(details.product_id) ?? null,
      amount: details.amount, currency: details.currency, customerEmail: details.customer_email,
      refundedAmount: details.refunded_amount ?? 0, reason: details.reason, orderNumber: details.order_number ?? null, recordedAt: row.created_at,
      disputes: Object.values(details.disputes ?? {}).sort((a, b) => a.created.localeCompare(b.created)),
      disputeOpen: details.dispute_open === true && details.order_number == null,
    };
  });
}
