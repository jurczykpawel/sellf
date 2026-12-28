/**
 * One refund operation for every place that returns a buyer's money: panel action, admin route,
 * API v1 and the approval of a refund request.
 *
 * Stripe payments: a Stripe refund, then the order, access, subscription and refund.issued.
 * Bank transfer payments: the seller sends the money back from the bank and confirms the amount;
 * record_transfer_refund records it with the same effects (status triggers, audit, refund.issued).
 * Orders paid outside Sellf (history import): the seller confirms the refund made there; recorded the same way.
 *
 * Repeated requests: each caller request has a tag. With an idempotency key the tag is that key of that
 * caller (API key or admin) and a repeat returns the refund recorded for it, without a time limit. Without a key the tag is the
 * operation itself (amount, initiator, or refund request): a repeat within REFUND_REPLAY_WINDOW_SECONDS
 * returns the refund it made instead of a second one (Stripe: a refund that failed or was canceled does
 * not count). The Stripe idempotency key additionally binds the refund state the caller read, so two
 * requests in flight at the same time create one refund.
 *
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (record_transfer_refund)
 * @see src/lib/services/refund-webhook-payload.ts (refund.issued)
 */
import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import { getStripeServer } from '@/lib/stripe/server';
import { stripeInstanceMetadata } from '@/lib/stripe/instance-marker';
import { revokeTransactionAccess } from '@/lib/services/access-revocation';
import { emitRefundIssuedWebhook, refundInitiatorMetadata } from '@/lib/services/refund-webhook-payload';
import { scheduleSubscriptionCancelAfterFullRefund } from '@/lib/services/subscription-refund-cancel';
import { REFUND_NOTE_MAX_LENGTH, remainingRefundableAmount } from '@/lib/refunds/flow';
import { unconfirmedRefundError } from '@/lib/refunds/confirmation';
import { takeRateLimitSlot } from '@/lib/rate-limiting';
import { getOrderStatusAfterRefund, getPaymentRefundStatus, isRecordedRefund, refundMethod, isRefundablePaymentStatus } from '@/lib/refunds/payment-status';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EventActor } from '@/lib/services/business-events';
import type { RefundMethod } from '@/lib/refunds/payment-status';
import type { Database } from '@/types/database';

type Client = SupabaseClient<Database>;
type PaymentRow = Database['public']['Tables']['payment_transactions']['Row'];

/** A repeat of the same request without an idempotency key within this time is not a new refund. */
export const REFUND_REPLAY_WINDOW_SECONDS = 600;
/** Printable ASCII, as Stripe accepts for its own Idempotency-Key. */
const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;
const REQUEST_TAG_METADATA = 'sellf_request';
export const STRIPE_REFUND_REASONS = ['duplicate', 'fraudulent', 'requested_by_customer'] as const;
export type StripeRefundReason = typeof STRIPE_REFUND_REASONS[number];

export function isValidIdempotencyKey(key: string): boolean {
  return IDEMPOTENCY_KEY_PATTERN.test(key);
}

export interface IssueRefundInput {
  db: Client;
  transactionId: string;
  /** Minor units; absent = everything still refundable. */
  amount?: number | null;
  /** The reason from the list, sent to receivers in refund.issued. */
  reason?: StripeRefundReason | null;
  /** The seller's own words, stored as the order's refund reason (defaults to `reason`); never sent as `reason`. */
  note?: string | null;
  source: 'admin' | 'api' | 'refund_request';
  adminId: string;
  actor: EventActor;
  /** Required when source is refund_request. */
  refundRequestId?: string;
  /** The request status the approval was decided on (recorded refunds). */
  refundRequestStatus?: string;
  idempotencyKey?: string | null;
  /** Recorded refunds (bank transfer, paid outside Sellf): the seller confirms the money was sent back. */
  bankTransferSent?: boolean;
  /** The hourly limit each new refund of this admin counts against (replays and refusals are not counted). */
  limitNewRefunds?: RefundRateLimit;
}

export const ISSUE_REFUND_ERRORS = [
  'invalid_amount', 'not_found', 'not_refundable', 'no_payment_intent', 'exceeds_remaining', 'transfer_not_confirmed',
  'external_refund_not_confirmed',
  'idempotency_conflict', 'request_in_progress', 'request_not_open', 'payment_system_unavailable', 'provider_failed', 'outcome_unknown', 'rate_limited',
] as const;
export type IssueRefundError = typeof ISSUE_REFUND_ERRORS[number];

export type IssueRefundResult =
  | {
      ok: true;
      method: RefundMethod;
      /** A repeat of an earlier request: nothing new was refunded. */
      replayed: boolean;
      refund: { id: string; amount: number; currency: string; status: string | null; reason: string | null };
      paymentStatus: string;
      totalRefunded: number;
      /** False when the order changed meanwhile: the money went back, the order needs a manual check. */
      recorded: boolean;
      accessRevocationFailed: boolean;
      subscriptionCancelFailed: boolean;
    }
  | { ok: false; error: IssueRefundError; status?: string; remaining?: number; retryAfterSeconds?: number;
      /** A refund of this request already exists in Stripe. */
      refundExists?: boolean };

/** RATE_LIMITS.ADMIN_REFUND (API) or RATE_LIMITS.PANEL_REFUND (panel), @see src/lib/rate-limiting.ts. */
export interface RefundRateLimit { actionType: string; maxRequests: number; windowMinutes: number }

interface RequestTag { tag: string; windowSeconds: number | null }

/** record_transfer_refund answer. */
interface TransferRefundResult {
  success: boolean; error?: string; replayed?: boolean; refundId: string; amount: number; currency: string;
  status: string; totalRefunded: number; remaining?: number;
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 40);
}

/** Takes a slot of the hourly refund limit just before a new refund is made; null = go ahead. */
async function refusedByLimit(input: IssueRefundInput): Promise<IssueRefundResult | null> {
  if (!input.limitNewRefunds) return null;
  const { actionType, maxRequests, windowMinutes } = input.limitNewRefunds;
  const slot = await takeRateLimitSlot(actionType, maxRequests, windowMinutes, input.adminId);
  return slot.allowed ? null : { ok: false, error: 'rate_limited', retryAfterSeconds: slot.retryAfterSeconds };
}

function requestTag(input: IssueRefundInput): RequestTag {
  // A key belongs to its caller (the API key, or the signed-in admin): another caller's same key is another request.
  const caller = `${input.actor.type}:${input.actor.id}`;
  if (input.idempotencyKey) return { tag: hash(`key:${caller}:${input.idempotencyKey}`), windowSeconds: null };
  const operation = input.source === 'refund_request'
    ? `request:${input.refundRequestId}`
    : `${input.source}:${caller}:${input.amount ?? 'rest'}`;
  return { tag: hash(operation), windowSeconds: REFUND_REPLAY_WINDOW_SECONDS };
}

export async function issueRefund(input: IssueRefundInput): Promise<IssueRefundResult> {
  // Amounts are whole minor units (grosze, cents); any other value is refused before any lookup.
  if (input.amount != null && (!Number.isSafeInteger(input.amount) || input.amount <= 0)) return { ok: false, error: 'invalid_amount' };
  const { data: transaction, error } = await input.db
    .from('payment_transactions').select('*').eq('id', input.transactionId).maybeSingle();
  if (error || !transaction) return { ok: false, error: 'not_found' };
  const tag = requestTag(input);
  const method = refundMethod(transaction);
  // The order keeps a shorter note than an answer to a refund request, and it must fit before money moves.
  const fitted = input.note ? { ...input, note: Array.from(input.note).slice(0, REFUND_NOTE_MAX_LENGTH).join('') } : input;
  if (!isRecordedRefund(method)) return refundThroughStripe(fitted, transaction, tag);
  return recordRefund(fitted, transaction, tag, method, input.note);
}

// ===== RECORDED (bank transfer, paid outside Sellf) =====

async function recordRefund(input: IssueRefundInput, transaction: PaymentRow, tag: RequestTag, method: RefundMethod, response: string | null | undefined): Promise<IssueRefundResult> {
  if (!input.bankTransferSent && method !== 'stripe') return { ok: false, error: unconfirmedRefundError(method) };
  // No amount = everything still refundable, decided under the order's lock, so a repeat is recognized first.
  const record = (hasSlot: boolean) => input.db.rpc('record_transfer_refund', {
    p_transaction_id: transaction.id, p_amount: input.amount ?? undefined, p_admin_id: input.adminId, p_actor: { ...input.actor },
    p_source: input.source, p_request_tag: tag.tag, p_window_seconds: tag.windowSeconds ?? undefined,
    p_reason: input.reason ?? undefined, p_note: input.note ?? undefined, p_refund_request_id: input.refundRequestId,
    p_request_status: input.refundRequestStatus, p_response: response ?? undefined, p_has_slot: hasSlot,
  });
  let { data, error } = await record(!input.limitNewRefunds);
  // Only a new refund needs a slot of the hourly limit; record_transfer_refund says when this one is new.
  if ((data as unknown as TransferRefundResult | null)?.error === 'limit_required') {
    const limited = await refusedByLimit(input);
    if (limited) return limited;
    ({ data, error } = await record(true));
  }
  if (error || !data) throw new Error('Could not record the transfer refund');
  const result = data as unknown as TransferRefundResult;
  if (!result.success) {
    const mapped: Record<string, IssueRefundError> = {
      not_found: 'not_found', not_transfer: 'not_refundable', not_refundable: 'not_refundable',
      exceeds_remaining: 'exceeds_remaining', request_tag_reused: 'idempotency_conflict', request_not_open: 'request_not_open',
    };
    return { ok: false, error: mapped[result.error ?? ''] ?? 'not_refundable', status: result.status, remaining: result.remaining };
  }
  return {
    ok: true, method, replayed: result.replayed === true,
    refund: { id: result.refundId, amount: result.amount, currency: result.currency, status: 'succeeded', reason: input.reason ?? null },
    paymentStatus: result.status, totalRefunded: Number(result.totalRefunded), recorded: true,
    accessRevocationFailed: false, subscriptionCancelFailed: false,
  };
}

// ===== STRIPE =====

const returnsMoney = (refund: Stripe.Refund) => refund.status !== 'failed' && refund.status !== 'canceled';

/**
 * The refund an earlier request with this tag made, if it counts as the same request, with the amount
 * refunded once it was made (it and the refunds before it), so a repeat answers what that refund left
 * whatever the order showed when this request read it.
 */
async function findRepeatedRefund(stripe: Stripe, paymentIntentId: string, tag: RequestTag): Promise<{ refund: Stripe.Refund; totalRefunded: number } | null> {
  const refunds = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
  const since = tag.windowSeconds === null ? null : Math.floor(Date.now() / 1000) - tag.windowSeconds;
  const index = refunds.data.findIndex(refund => refund.metadata?.[REQUEST_TAG_METADATA] === tag.tag
    && (since === null || (refund.created >= since && returnsMoney(refund))));
  if (index < 0) return null;
  // Newest first: this refund and the ones after it in the list were made by the time it was.
  const totalRefunded = refunds.data.slice(index).filter(returnsMoney).reduce((sum, refund) => sum + refund.amount, 0);
  return { refund: refunds.data[index], totalRefunded };
}

function refundSummary(refund: Stripe.Refund, fallbackAmount: number) {
  return { id: refund.id, amount: refund.amount ?? fallbackAmount, currency: refund.currency.toUpperCase(), status: refund.status ?? null, reason: refund.reason ?? null };
}

async function refundThroughStripe(input: IssueRefundInput, transaction: PaymentRow, tag: RequestTag): Promise<IssueRefundResult> {
  if (!transaction.stripe_payment_intent_id) return { ok: false, error: 'no_payment_intent' };
  const alreadyRefunded = Number(transaction.refunded_amount || 0);
  const remaining = remainingRefundableAmount(transaction);
  const refundAmount = input.amount ?? remaining;
  const refusal: IssueRefundResult | null = !isRefundablePaymentStatus(transaction.status)
    ? { ok: false, error: 'not_refundable', status: transaction.status }
    : refundAmount <= 0 || refundAmount > remaining ? { ok: false, error: 'exceeds_remaining', remaining } : null;
  // A refused request can still be the repeat of one that already refunded; nothing refunded = nothing to repeat.
  if (refusal && alreadyRefunded === 0) return refusal;

  let stripe: Stripe;
  try {
    stripe = await getStripeServer();
  } catch {
    return refusal ?? { ok: false, error: 'payment_system_unavailable' };
  }

  // From the create call on, a lost answer no longer tells whether the money went back.
  let sent = false;
  try {
    let repeated: Awaited<ReturnType<typeof findRepeatedRefund>> = null;
    try {
      repeated = await findRepeatedRefund(stripe, transaction.stripe_payment_intent_id, tag);
    } catch (error) {
      // The refusal stands when the earlier refunds cannot be read.
      if (!refusal) throw error;
    }
    if (repeated) {
      const { refund, totalRefunded } = repeated;
      if (input.amount != null && refund.amount !== input.amount) return { ok: false, error: 'idempotency_conflict', refundExists: true };
      const paymentStatus = getPaymentRefundStatus(totalRefunded, transaction.amount);
      return {
        ok: true, method: 'stripe', replayed: true, refund: refundSummary(refund, refund.amount),
        paymentStatus, totalRefunded, recorded: true,
        ...await finishFullRefund(input, stripe, transaction, paymentStatus === 'refunded'),
      };
    }
    if (refusal) return refusal;
    const limited = await refusedByLimit(input);
    if (limited) return limited;

    const metadata: Record<string, string> = {
      ...(input.source === 'refund_request'
        ? { refund_request_id: input.refundRequestId!, refunded_by: input.adminId }
        : refundInitiatorMetadata(input.source, input.adminId)),
      original_transaction_id: transaction.id,
      [REQUEST_TAG_METADATA]: tag.tag,
      ...(await stripeInstanceMetadata()),
    };
    // Same tag and same refund state read = the same refund, also for two requests in flight.
    const idempotencyKey = `sellf-refund-${transaction.id}-${tag.windowSeconds === null
      ? tag.tag : hash(`${tag.tag}:${alreadyRefunded}:${transaction.refund_id ?? '-'}`)}`;
    sent = true;
    const refund = await stripe.refunds.create({
      payment_intent: transaction.stripe_payment_intent_id,
      amount: refundAmount,
      ...(input.reason ? { reason: input.reason } : {}),
      metadata,
    }, { idempotencyKey });

    return await recordStripeRefund(input, stripe, transaction, refund, refundAmount, alreadyRefunded);
  } catch (error) {
    if (error instanceof Stripe.errors.StripeIdempotencyError) return { ok: false, error: 'idempotency_conflict' };
    // Stripe is still running the first request with this key (its own retries did not outlast it).
    if (error instanceof Stripe.errors.StripeError && error.code === 'idempotency_key_in_use') return { ok: false, error: 'request_in_progress' };
    // Refunded in Stripe (e.g. in its dashboard) before Sellf recorded it: already refunded, not a Stripe failure.
    if (error instanceof Stripe.errors.StripeError && error.code === 'charge_already_refunded') return { ok: false, error: 'not_refundable', status: 'refunded' };
    if (error instanceof Stripe.errors.StripeError) {
      console.error('[refund] Stripe refund failed:', error.code ?? error.type);
      const unknown = sent && (error instanceof Stripe.errors.StripeConnectionError || error instanceof Stripe.errors.StripeAPIError);
      return { ok: false, error: unknown ? 'outcome_unknown' : 'provider_failed' };
    }
    // Anything else after the call (e.g. while recording the refund) may follow a refund Stripe made.
    if (sent) throw error;
    console.error('[refund] Refund not sent to Stripe:', error instanceof Error ? error.message : error);
    return { ok: false, error: 'provider_failed' };
  }
}

async function recordStripeRefund(
  input: IssueRefundInput, stripe: Stripe, transaction: PaymentRow, refund: Stripe.Refund, refundAmount: number, alreadyRefunded: number,
): Promise<IssueRefundResult> {
  const refunded = refund.amount ?? refundAmount;
  const totalRefunded = alreadyRefunded + refunded;
  const isFullRefund = totalRefunded >= transaction.amount;
  const nextStatus = await getOrderStatusAfterRefund(input.db, transaction, totalRefunded, transaction.amount);
  const refundedAt = new Date().toISOString();

  // Optimistic lock: the charge.refunded webhook or a concurrent refund may have recorded it already.
  const { data: updatedRows, error: updateError } = await input.db
    .from('payment_transactions')
    .update({
      status: nextStatus,
      refund_id: refund.id,
      refund_status: refund.status,
      refunded_amount: totalRefunded,
      refunded_at: refundedAt,
      refunded_by: input.adminId,
      refund_reason: input.note ?? input.reason ?? null,
      updated_at: refundedAt,
    })
    .eq('id', transaction.id)
    .eq('status', transaction.status)
    .eq('refunded_amount', alreadyRefunded)
    .select('id');
  if (updateError) console.error('[refund] Order update failed after the Stripe refund:', updateError.message);
  const recorded = !updateError && !!updatedRows?.length;
  // The same refund recorded by another writer: a request with the same key that was ahead of this one
  // (Stripe then replays its refund), or the charge.refunded webhook.
  const current = recorded || updateError ? null : (await input.db.from('payment_transactions')
    .select('status, refunded_amount, refund_id').eq('id', transaction.id).maybeSingle()).data;
  const recordedElsewhere = current?.refund_id === refund.id;
  const replayed = (refund as Stripe.Response<Stripe.Refund>).lastResponse?.headers?.['idempotent-replayed'] === 'true';
  // A replay: the first request told receivers. It may have stopped before ending access, so the
  // (idempotent) end of a full refund runs again.
  if (recordedElsewhere && replayed) {
    return {
      ok: true, method: 'stripe', replayed: true, refund: refundSummary(refund, refunded), paymentStatus: current.status,
      totalRefunded: Number(current.refunded_amount), recorded: true,
      ...await finishFullRefund(input, stripe, transaction, current.status === 'refunded'),
    };
  }

  // The money went back: access ends on a full refund even when another writer recorded it.
  const accessRevocationFailed = isFullRefund && !await revokeRefundedAccess(input, transaction);

  // Receivers hear about it once, from the writer that recorded it (the webhook otherwise).
  // The money is already back, so a failure here never turns the refund into an error: the notification stays
  // unconfirmed and the Stripe delivery of the same refund sends it.
  if (recorded) {
    try {
      await emitRefundIssuedWebhook({
        supabaseClient: input.db,
        transaction,
        stripeRefundId: refund.id,
        refundAmount: refunded,
        refundCurrency: refund.currency,
        refundReason: refund.reason || input.reason || null,
        refundStatus: refund.status,
        previousRefundedAmount: alreadyRefunded,
        totalRefunded,
        isFullRefund,
        statusBefore: transaction.status,
        statusAfter: nextStatus,
        refundedAt,
        initiatedByAdminId: input.adminId,
        ...(input.refundRequestId ? { refundRequestId: input.refundRequestId } : {}),
        source: input.source,
      });
    } catch (error) {
      console.error('[refund] Notification failed after the Stripe refund:', error);
    }
  }

  const subscriptionCancelFailed = isFullRefund && !await cancelRefundedSubscription(input, stripe, transaction);

  return {
    ok: true, method: 'stripe', replayed: false, refund: refundSummary(refund, refunded),
    paymentStatus: recorded ? nextStatus : current?.status ?? transaction.status,
    totalRefunded: recordedElsewhere ? Number(current.refunded_amount) : totalRefunded, recorded: recorded || recordedElsewhere,
    accessRevocationFailed, subscriptionCancelFailed,
  };
}

/** Ends the access of a fully refunded order (idempotent); false when part of it could not be ended. */
async function revokeRefundedAccess(input: IssueRefundInput, transaction: PaymentRow): Promise<boolean> {
  const revocation = await revokeTransactionAccess(input.db, {
    transactionId: transaction.id, productId: transaction.product_id, sessionId: transaction.session_id,
  });
  if (!revocation.success) console.error('[refund] Revocation warnings:', revocation.warnings);
  return revocation.success;
}

/** Ends the subscription of a fully refunded order in Stripe (idempotent); false when Stripe could not. */
async function cancelRefundedSubscription(input: IssueRefundInput, stripe: Stripe, transaction: PaymentRow): Promise<boolean> {
  const cancelResult = await scheduleSubscriptionCancelAfterFullRefund({ supabase: input.db, stripe, transaction });
  if (!cancelResult.ok) console.error('[refund] Subscription cancel scheduling failed:', cancelResult.reason);
  return cancelResult.ok;
}

/** A repeated request of a full refund finishes what an interrupted first request may have left undone. */
async function finishFullRefund(input: IssueRefundInput, stripe: Stripe, transaction: PaymentRow, isFullRefund: boolean) {
  if (!isFullRefund) return { accessRevocationFailed: false, subscriptionCancelFailed: false };
  return {
    accessRevocationFailed: !await revokeRefundedAccess(input, transaction),
    subscriptionCancelFailed: !await cancelRefundedSubscription(input, stripe, transaction),
  };
}
