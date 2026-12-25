/**
 * Apply the stored dispute decision before delivering its durable consumer notification.
 * @see supabase/migrations/20261110235905_release_2026_11_0_fulfillment_core.sql
 */
import { isDemoMode } from '@/lib/demo-guard';
import { mailOrderLicenses } from '@/lib/license-keys/license-mail';
import { purchaseEventMail } from '@/lib/events/mail';
import { webhookSalesFields, type SalesRow } from '@/lib/payments/sales-fields';
import { buildLicenseRevokeWebhookData } from '@/lib/services/license-revoke-webhook-payload';
import type { RevokedLicenseRow } from '@/lib/services/license-revoke-webhook-payload';
import { WebhookService } from '@/lib/services/webhook-service';
import { findTransactionByOrderId } from '@/lib/services/transaction-lookup';
import { shouldWaitForManagedFulfillment } from '@/lib/payment/managed-order';
import { pendingPaymentResult } from '@/lib/stripe/pending-payment';
import { recordHeldPaymentDispute } from '@/lib/stripe/payment-reconciliation';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import type Stripe from 'stripe';
import type { createAdminClient } from '@/lib/supabase/admin';

const STRIPE_REDELIVERY_SECONDS = 3 * 86400;

/**
 * @param eventCreated Stripe event time (seconds) of `eventDispute`; a dispute recorded on a held payment keeps the
 *   newest event. Defaults to now for a dispute just retrieved from Stripe.
 */
export async function handleChargeDispute(
  eventDispute: Stripe.Dispute, db: ReturnType<typeof createAdminClient>, stripe: Stripe,
  closed: boolean, eventCreated: number = Math.floor(Date.now() / 1000),
  source: 'webhook' | 'fulfillment' = 'webhook',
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
  const outcomeClosed = closed || ['won', 'lost', 'warning_closed', 'prevented'].includes(dispute.status);
  const transaction = await findTransactionByOrderId<SalesRow & { customer_email: string | null; user_id: string | null; metadata: { locale?: string } | null; fulfillment_pending: boolean; id: string; order_number: number; product_id: string; session_id: string | null; stripe_invoice_id: string | null; status: string; refunded_amount: number | null }>(
    db,paymentIntentId,'id, customer_email, user_id, metadata, order_number, fulfillment_pending, sales_mode, tax_liability, presentment_amount, presentment_currency, base_currency, base_amount, fx_rate, fx_rate_mid, fx_margin_bps, fx_source, fx_rate_at, product_id, session_id, stripe_invoice_id, status, refunded_amount',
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
  // A stored outcome can finish notification even if a win returned the order to completed.
  const awaitingFulfillment = source === 'webhook' && shouldWaitForManagedFulfillment(transaction, charge.created);
  const awaitingRefund = charge.amount_refunded !== (transaction.refunded_amount ?? 0);
  if ((awaitingFulfillment || awaitingRefund)
    && !await isDisputeStateStored(db, dispute.id, transaction.id, dispute.status, outcomeClosed)) {
    return { processed: false, message: awaitingFulfillment
      ? 'Managed payment awaiting fulfillment' : 'Refund state awaiting reconciliation' };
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
  const productsById = new Map<string, unknown>(product ? [[product.id, product]] : []);
  const productFor = async (productId: string): Promise<unknown | null> => {
    if (!productsById.has(productId)) {
      const { data, error } = await db.from('products').select('id, name, slug').eq('id', productId).single();
      if (error) return null;
      productsById.set(productId, data);
    }
    return productsById.get(productId);
  };
  const order = { id: payment.id, orderId: payment.id, orderNumber: transaction.order_number };
  /** A guest entitlement has no access record: its guest purchase stands for it, as in access.* of a signed-in buyer. */
  const guestAccessEvent = (change: GuestAccessChange, accessProduct: unknown) => {
    const occurredAt = new Date().toISOString();
    const suspended = change.kind === 'suspended';
    return {
      customer: payload.customer, product: accessProduct, reason: suspended ? 'stripe_dispute' : 'dispute_won',
      ...(suspended ? { revocationReason: 'dispute' } : {}),
      actor: { type: 'system', id: null }, occurredAt, sourceOrder: order, sourceOrders: [order],
      accessGrantedAt: change.grantedAt, accessExpiresAt: change.expiresAt, grantSource: 'purchase', accessEndsAt: change.expiresAt,
      access: { id: change.guestPurchaseId, grantedAt: change.grantedAt, expiresAt: change.expiresAt, updatedAt: occurredAt,
        statusBefore: suspended ? 'active' : 'revoked', statusAfter: suspended ? 'revoked' : 'active',
        expiredAt: null, revokedAt: suspended ? occurredAt : null },
    };
  };
  const guestChanges = details.accessRevoked === true
    ? await suspendedGuestAccess(db, dispute.id) : restoredGuestAccess(details.restoredAccess);
  if (!guestChanges) return { processed: false, message: 'Suspended guest access unavailable' };
  // A chargeback after a closed inquiry suspends the same purchases again.
  const round = details.reopenedAt ? `:${details.reopenedAt}` : '';
  for (const change of guestChanges) {
    const accessProduct = await productFor(change.productId);
    if (!accessProduct) return { processed: false, message: 'Disputed product unavailable' };
    await WebhookService.trigger('access.updated', guestAccessEvent(change, accessProduct), db, change.productId,
      `dispute:${dispute.id}:guest${change.kind === 'suspended' ? '-suspended' : ''}:${change.guestPurchaseId}:${change.productId}${round}`);
  }
  await WebhookService.trigger(outcomeClosed ? 'dispute.closed' : 'dispute.created', {
    ...payload, product: { ...(payload.product as object), ...product }, payment: { ...payment, ...webhookSalesFields(transaction), orderNumber: transaction.order_number, paymentIntentId }, dispute: { ...details, restoredLicenses, stripeChargeId: chargeId },
  },db,transaction.product_id);
  // The plain guest fallback may already be gone. A restored order uses the same
  // durable mail claim as fulfillment, including on replay of the stored outcome.
  if (restoredLicenses.length && !isDemoMode() && transaction.customer_email) {
    const email = transaction.customer_email;
    const { data: keys, error } = await db.from('issued_licenses').select('product_id,license_key')
      // Licenses are saved under any of the order's references: subscriptions use the invoice.
      .in('order_id', [transaction.id, transaction.session_id, paymentIntentId, transaction.stripe_invoice_id].filter((ref): ref is string => !!ref))
      .is('revoked_at', null).order('product_id');
    if (error) return { processed: false, message: 'Restored licenses unavailable' };
    if (keys.length) {
      // Only while Stripe can still redeliver the payment does fulfillment finish the set; then send what exists.
      if (transaction.fulfillment_pending && Date.now() / 1000 - charge.created < STRIPE_REDELIVERY_SECONDS) {
        const lines = await db.from('payment_line_items').select('product_id').eq('transaction_id', transaction.id).throwOnError();
        const components = await db.rpc('order_granted_components', { p_transaction_id: transaction.id }).throwOnError();
        const ids = [transaction.product_id, ...components.data, ...lines.data.flatMap(l => l.product_id ?? [])];
        const expected = await db.from('products').select('id').in('id', ids).eq('issue_license_on_purchase', true).throwOnError();
        if (expected.data.some(p => !keys.some(k => k.product_id === p.id)))
          return { processed: true, message: 'Fulfillment will mail the complete order' };
      }
      // Judged one by one: a key that ended meanwhile does not hold back the others.
      const checks = await Promise.all(keys.map(k => db.rpc('license_mail_is_current', { p_email: email, p_keys: [k.license_key] })));
      if (checks.some(check => check.error)) return { processed: false, message: 'License state unavailable' };
      const current = keys.filter((_, i) => checks[i].data);
      if (current.length) {
        const locale = transaction.metadata?.locale === 'pl' ? 'pl' : 'en';
        const mailData = await purchaseEventMail(email, transaction.product_id, undefined, undefined, locale,
          { allowPending: true, transactionId: transaction.id });
        const delivery = await mailOrderLicenses(db, { email, userId: transaction.user_id, locale, mailData,
          licenses: current.flatMap(k => k.product_id ? [{ productId: k.product_id, token: k.license_key }] : []) });
        if (delivery === 'failed') return { processed: false, message: 'License mail registration unavailable' };
      }
    }
  }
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

interface GuestAccessChange {
  kind: 'suspended' | 'restored';
  guestPurchaseId: string;
  productId: string;
  grantedAt: unknown;
  expiresAt: unknown;
}

/** Guest entitlements a dispute that ended in the seller's favour gave back (the RPC lists them in restoredAccess). */
function restoredGuestAccess(restoredAccess: unknown): GuestAccessChange[] {
  return (Array.isArray(restoredAccess) ? restoredAccess as Array<Record<string, unknown>> : [])
    .filter(access => access.guestPurchaseId && !access.userId)
    .map(access => ({ kind: 'restored', guestPurchaseId: String(access.guestPurchaseId), productId: String(access.productId),
      grantedAt: access.grantedAt, expiresAt: access.expiresAt }));
}

/** Guest entitlements the dispute suspended (dispute_suspended_guest_access). null = cannot be read. */
async function suspendedGuestAccess(db: ReturnType<typeof createAdminClient>, disputeId: string): Promise<GuestAccessChange[] | null> {
  const { data, error } = await db.rpc('dispute_suspended_guest_access', { p_dispute_id: disputeId });
  if (error) return null;
  return (data ?? []).map(row => ({ kind: 'suspended', guestPurchaseId: row.guest_purchase_id, productId: row.product_id,
    grantedAt: row.granted_at, expiresAt: row.expires_at }));
}
