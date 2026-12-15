/**
 * Apply the stored dispute decision before delivering its durable consumer notification.
 * @see supabase/migrations/20261110235905_release_2026_11_0_fulfillment_core.sql
 */
import { buildLicenseRevokeWebhookData } from '@/lib/services/license-revoke-webhook-payload';
import type { RevokedLicenseRow } from '@/lib/services/license-revoke-webhook-payload';
import { WebhookService } from '@/lib/services/webhook-service';
import { findTransactionByOrderId } from '@/lib/services/transaction-lookup';
import { pendingPaymentResult } from '@/lib/stripe/pending-payment';
import { recordHeldPaymentDispute } from '@/lib/stripe/payment-reconciliation';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import type Stripe from 'stripe';
import type { createAdminClient } from '@/lib/supabase/admin';

/**
 * @param eventCreated Stripe event time (seconds) of `eventDispute`; a dispute recorded on a held payment keeps the
 *   newest event. Defaults to now for a dispute just retrieved from Stripe.
 */
export async function handleChargeDispute(
  eventDispute: Stripe.Dispute, db: ReturnType<typeof createAdminClient>, stripe: Stripe,
  closed: boolean, eventCreated: number = Math.floor(Date.now() / 1000),
): Promise<{ processed: boolean; message: string }> {
  let dispute = eventDispute.charge ? eventDispute : await stripe.disputes.retrieve(eventDispute.id);
  const chargeId = typeof dispute.charge === 'string' ? dispute.charge : dispute.charge?.id;
  if (!chargeId) return { processed: false, message: 'Dispute charge unavailable' };
  let charge: Stripe.Charge;
  try {
    charge = await stripe.charges.retrieve(chargeId);
  } catch (error) {
    if ((error as { code?: string }).code === 'resource_missing') return { processed: true, message: 'Dispute charge not found' };
    throw error;
  }
  let intent = charge.payment_intent ?? dispute.payment_intent;
  if (!intent) {
    dispute = await stripe.disputes.retrieve(dispute.id);
    intent = dispute.payment_intent;
  }
  const paymentIntentId = typeof intent === 'string' ? intent : intent?.id;
  if (!paymentIntentId) return { processed: true, message: 'Dispute has no payment intent' };
  const outcomeClosed = closed || ['won', 'lost', 'warning_closed'].includes(dispute.status);
  const transaction = await findTransactionByOrderId<{ id: string; order_number: number; product_id: string; session_id: string | null; status: string; refunded_amount: number | null }>(
    db,paymentIntentId,'id, order_number, product_id, session_id, status, refunded_amount',
  );
  if (!transaction || transaction.status === 'pending') {
    // Held for the administrator without an order: recorded on its reconciliation record, then acknowledged (W362).
    if (await recordHeldPaymentDispute(db, paymentIntentId, {
      id: dispute.id, status: dispute.status, closed: outcomeClosed, amount: dispute.amount,
      currency: (dispute.currency ?? '').toUpperCase(), reason: dispute.reason, created: new Date(dispute.created * 1000).toISOString(),
      event_created: new Date(eventCreated * 1000).toISOString(),
    })) {
      return { processed: true, message: 'Dispute recorded on a held payment without an order' };
    }
    if (transaction) return { processed: false, message: 'Payment awaiting completion' };
    return pendingPaymentResult(db,stripe,paymentIntentId);
  }
  // The refund state decides what a new dispute state suspends; a state already stored (e.g. applied by the
  // completion of a held payment) changes nothing, so only its notification is sent.
  if (charge.amount_refunded !== (transaction.refunded_amount ?? 0)
    && !await isDisputeStateStored(db, dispute.id, transaction.id, dispute.status, outcomeClosed)) {
    return { processed: false, message: 'Refund state awaiting reconciliation' };
  }
  const { data, error } = await db.rpc('apply_payment_dispute', {
    p_transaction_id: transaction.id, p_dispute_id: dispute.id, p_status: dispute.status,
    p_closed: outcomeClosed, p_reason: dispute.reason, p_amount: dispute.amount, p_currency: dispute.currency,
    p_created: new Date(dispute.created * 1000).toISOString(),
  });
  if (error) return { processed: false, message: 'Dispute state unavailable' };
  if (!data) return { processed: true, message: 'Dispute outcome already final' };
  const payload = data as Record<string, unknown>;
  const details = payload.dispute as Record<string, unknown>;
  const payment = payload.payment as Record<string, unknown>;
  const restoredLicenses = Array.isArray(details.restoredLicenses) ? details.restoredLicenses.map(raw => {
    const data = buildLicenseRevokeWebhookData(raw as RevokedLicenseRow, getCanonicalOriginOrNull() ?? '');
    return { ...data.license, productId: data.product.id, crlUrl: data.crlUrl };
  }) : [];
  const { data: product, error: productError } = await db.from('products')
    .select('id, name, slug').eq('id', transaction.product_id).single();
  if (productError) return { processed: false, message: 'Dispute product unavailable' };
  const restoredAccess = Array.isArray(details.restoredAccess) ? details.restoredAccess : [];
  for (const access of restoredAccess as Array<Record<string, unknown>>) {
    if (!access.guestPurchaseId || access.userId || details.status !== 'won') continue;
    const productId = String(access.productId);
    const { data: accessProduct, error: accessProductError } = productId === product?.id
      ? { data: product, error: null }
      : await db.from('products').select('id, name, slug').eq('id', productId).single();
    if (accessProductError) return { processed: false, message: 'Restored product unavailable' };
    const occurredAt = new Date().toISOString();
    await WebhookService.trigger('access.updated', {
      customer: payload.customer, product: accessProduct, reason: 'dispute_won',
      actor: { type: 'system', id: null }, occurredAt,
      sourceOrder: { id: payment.id, orderId: payment.id, orderNumber: transaction.order_number },
      sourceOrders: [{ id: payment.id, orderId: payment.id, orderNumber: transaction.order_number }],
      accessGrantedAt: access.grantedAt, accessExpiresAt: access.expiresAt,
      grantSource: 'purchase', accessEndsAt: access.expiresAt,
      access: { id: access.guestPurchaseId, grantedAt: access.grantedAt, expiresAt: access.expiresAt,
        updatedAt: occurredAt, statusBefore: 'revoked', statusAfter: 'active', expiredAt: null, revokedAt: null },
    }, db, productId, `dispute:${dispute.id}:guest:${access.guestPurchaseId}:${productId}`);
  }
  await WebhookService.trigger(outcomeClosed ? 'dispute.closed' : 'dispute.created', {
    ...payload, product: { ...(payload.product as object), ...product }, payment: { ...payment, paymentIntentId }, dispute: { ...details, restoredLicenses, stripeChargeId: chargeId },
  },db,transaction.product_id);
  return { processed: true, message: 'Dispute outcome recorded and integrations notified' };
}

/** True when this dispute is already stored on the order with this status and outcome. Throws on a read error. */
async function isDisputeStateStored(
  db: ReturnType<typeof createAdminClient>, disputeId: string, transactionId: string, status: string, closed: boolean,
): Promise<boolean> {
  const { data, error } = await db.from('payment_disputes').select('transaction_id, status, closed')
    .eq('stripe_dispute_id', disputeId).maybeSingle();
  if (error) throw new Error('Dispute state unavailable');
  return data?.transaction_id === transactionId && data.status === status && data.closed === closed;
}
