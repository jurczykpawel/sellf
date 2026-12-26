/**
 * Refund request list item: the `GET /api/v1/refund-requests` response the admin panel and integrators read.
 * The schema is the published OpenAPI response; the transform is typed by it.
 * @see src/lib/api/openapi/operations.ts (list_refund_requests)
 */
import { z } from 'zod';
import { canReadBuyers } from '@/lib/api/api-keys';
import { approvalRefundAmount } from '@/lib/refunds/flow';
import { refundMethod } from '@/lib/refunds/payment-status';

const minor = z.number().int().describe('Minor units');
const nullableString = z.string().nullable();

export const refundRequestListItemSchema = z.strictObject({
  id: z.string(),
  user_id: nullableString,
  product_id: z.string(),
  transaction_id: nullableString,
  customer_email: nullableString.describe('E-mail and order ids are null for a key without users:read or payments:read'),
  requested_amount: minor,
  currency: z.string(),
  reason: nullableString,
  status: z.string(),
  admin_response: nullableString,
  processed_at: nullableString,
  created_at: z.string(),
  updated_at: z.string(),
  product_name: z.string().optional(),
  purchase_date: z.string().optional(),
  refund_method: z.enum(['stripe', 'bank_transfer', 'external']).nullable()
    .describe('How an approval returns the money: a Stripe refund, a bank transfer the seller sends and confirms (bank_transfer_sent: true), or a refund the seller made outside Sellf for an order paid there (confirmed the same way)'),
  refundable_amount: minor.nullable().describe('Minor units still refundable on the order'),
  approval_amount: minor.nullable()
    .describe('Minor units an approval without amount refunds: the requested amount, at most the refundable rest'),
  failed_refund_id: nullableString
    .describe('The order\'s last refund failed or was canceled in Stripe; the request went back to pending for a new decision'),
  payment_status: nullableString
    .describe('Current status of the order (completed, partially_refunded, refunded, disputed, ...); approval needs a refundable one'),
  product: z.strictObject({ id: z.string(), name: z.string(), slug: z.string() }).nullable(),
  transaction: z.strictObject({
    id: nullableString, customer_email: nullableString, amount: minor, currency: z.string(), created_at: z.string(),
  }).nullable(),
});

export type RefundRequestListItem = z.infer<typeof refundRequestListItemSchema>;

interface RefundListProductRelation {
  id: string;
  name: string;
  slug: string;
}

interface RefundListTransactionRelation {
  id: string;
  customer_email: string;
  amount: number;
  currency: string;
  created_at: string;
  payment_provider?: string | null;
  stripe_payment_intent_id?: string | null;
  refunded_amount?: number | null;
  refund_id?: string | null;
  refund_status?: string | null;
  status?: string | null;
}

interface RefundListRow {
  id: string;
  user_id: string | null;
  product_id: string;
  transaction_id: string;
  customer_email: string;
  requested_amount: number;
  currency: string;
  reason: string | null;
  status: string;
  admin_response: string | null;
  processed_at: string | null;
  created_at: string;
  updated_at: string;
  product: RefundListProductRelation | RefundListProductRelation[] | null;
  transaction: RefundListTransactionRelation | RefundListTransactionRelation[] | null;
}

function firstRelation<T>(relation: T | T[] | null): T | null {
  if (Array.isArray(relation)) return relation[0] ?? null;
  return relation;
}

export function transformRefundRequestListItem(req: RefundListRow): RefundRequestListItem {
  const product = firstRelation(req.product);
  const transaction = firstRelation(req.transaction);

  return {
    id: req.id,
    user_id: req.user_id,
    product_id: req.product_id,
    transaction_id: req.transaction_id,
    customer_email: req.customer_email,
    requested_amount: req.requested_amount,
    currency: req.currency,
    reason: req.reason,
    status: req.status,
    admin_response: req.admin_response,
    processed_at: req.processed_at,
    created_at: req.created_at,
    updated_at: req.updated_at,
    product_name: product?.name,
    purchase_date: transaction?.created_at,
    // How the money goes back on approval, and what is left to return.
    refund_method: transaction ? refundMethod(transaction) : null,
    refundable_amount: transaction ? Math.max(transaction.amount - Number(transaction.refunded_amount ?? 0), 0) : null,
    // What approving without an amount returns: the requested amount, at most the refundable rest.
    approval_amount: transaction ? approvalRefundAmount({
      requestedAmount: req.requested_amount, transactionAmount: transaction.amount,
      remaining: Math.max(transaction.amount - Number(transaction.refunded_amount ?? 0), 0),
    }) : null,
    // The last refund of the order did not complete: the request was reopened for a new decision.
    failed_refund_id: transaction?.refund_id && (transaction.refund_status === 'failed' || transaction.refund_status === 'canceled')
      ? transaction.refund_id : null,
    payment_status: transaction?.status ?? null,
    product: product ? { id: product.id, name: product.name, slug: product.slug } : null,
    transaction: transaction
      ? {
          id: transaction.id,
          customer_email: transaction.customer_email,
          amount: transaction.amount,
          currency: transaction.currency,
          created_at: transaction.created_at,
        }
      : null,
  };
}

interface RefundRequestBuyer {
  customer_email: string | null;
  transaction_id: string | null;
  transaction: { id: string | null; customer_email: string | null; stripe_payment_intent_id?: string | null } | null;
}

/** The refund request as the calling key may read it. */
export function refundRequestForCaller<T extends RefundRequestBuyer>(request: T, scopes: string[]): T {
  if (canReadBuyers(scopes)) return request;
  const { transaction } = request;
  return {
    ...request, customer_email: null, transaction_id: null,
    transaction: transaction && {
      ...transaction, id: null, customer_email: null, ...('stripe_payment_intent_id' in transaction && { stripe_payment_intent_id: null }),
    },
  };
}

const method = refundRequestListItemSchema.shape.refund_method.unwrap();

export const refundPaymentResponse = z.looseObject({
  payment_id: z.string(),
  refund: z.looseObject({
    id: z.string(), amount: minor, currency: z.string(), status: nullableString, reason: nullableString, method,
  }),
  payment_status: z.string(), total_refunded: minor, created_at: z.string(),
  idempotent_replay: z.literal(true).optional(),
  warning: z.string().optional(), subscription_warning: z.string().optional(),
});

const listFields = refundRequestListItemSchema.shape;
export const refundRequestResponse = z.looseObject({
  ...refundRequestListItemSchema.omit({
    product_name: true, purchase_date: true, refund_method: true, refundable_amount: true,
    approval_amount: true, failed_refund_id: true, payment_status: true,
  }).shape,
  admin_id: nullableString,
  product: z.looseObject({
    ...listFields.product.unwrap().shape, price: z.number(), currency: z.string(),
  }).nullable(),
  transaction: z.looseObject({
    ...listFields.transaction.unwrap().shape, status: z.string(), stripe_payment_intent_id: nullableString,
  }).nullable(),
});

export const reviewRefundResponse = z.looseObject({
  id: z.string(), status: z.enum(['approved', 'rejected']), message: z.string(),
  stripe_refund_created: z.boolean().optional(), warning: z.literal('concurrent_modification').optional(),
  refund_method: method.optional(), refund_id: z.string().optional(), refunded_amount: minor.optional(),
});
