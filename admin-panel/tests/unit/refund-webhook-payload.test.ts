import { describe, expect, it } from 'vitest';
import failedRefund from '../fixtures/stripe/refund_failed_current.json';
import {
  buildRefundIssuedPayload,
  buildRefundIssuedPayloadFromTransaction,
  buildTransferRefundIssuedPayload,
  refundInitiatorFromStripe,
} from '@/lib/services/refund-webhook-payload';

/** Mock supabase: products + payment_transactions(net_total,tax_total) + payment_line_items(main). */
function mockSupabaseFor(opts: {
  product?: Record<string, unknown> | null;
  tx?: {
    order_number?: number; net_total: number | null; tax_total: number | null; product_name?: string;
    subscription_id?: string | null; stripe_invoice_id?: string | null;
  } | null;
  mainLine?: { vat_exempt?: boolean | null; taxability_reason?: string | null; vat_rate?: number | null } | null;
  bumpLines?: Array<{ vat_rate: number | null }>;
  subscription?: { stripe_subscription_id: string; stripe_customer_id: string } | null;
}) {
  const lines = [
    ...(opts.mainLine ? [{ item_type: 'main_product', vat_rate: null, ...opts.mainLine }] : []),
    ...(opts.bumpLines ?? []).map((line) => ({ item_type: 'order_bump', vat_exempt: false, taxability_reason: null, ...line })),
  ];
  const dataFor = (table: string) =>
    table === 'products' ? (opts.product ?? null)
    : table === 'payment_transactions' ? (opts.tx ?? null)
    : table === 'subscriptions' ? (opts.subscription ?? null)
    : null;
  return {
    from(table: string) {
      // chainable so .select().eq().eq()….maybeSingle() works for any number of eq();
      // awaiting the chain itself returns the line-item list.
      const chain = {
        eq: () => chain,
        maybeSingle: async () => ({ data: dataFor(table), error: null }),
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: table === 'payment_line_items' ? lines : [], error: null }),
      };
      return { select: () => chain };
    },
  } as any;
}

const txRow = {
  id: 'pay_1', user_id: null, product_id: 'prod_1', session_id: 'cs_1',
  stripe_payment_intent_id: 'pi_1', amount: 12300, currency: 'PLN',
  status: 'completed', customer_email: 'b@e.com',
};
const productRow = { id: 'prod_1', name: 'C', slug: 'c', price: 100, currency: 'PLN', icon: null };

const product = {
  id: 'prod_123',
  name: 'Refunded Course',
  slug: 'refunded-course',
  price: 19900,
  currency: 'PLN',
  icon: 'R',
};

describe('refund webhook payload', () => {
  it('builds a refund.issued payload consistent with purchase/subscription payloads', () => {
    const payload = buildRefundIssuedPayload({
      customer: {
        locale: 'en',
        email: 'customer@example.com',
        userId: 'user_123',
      },
      product,
      payment: {
        id: 'pay_123',
        amount: 19900,
        currency: 'PLN',
        sessionId: 'cs_test_123',
        paymentIntentId: 'pi_test_123',
        statusBefore: 'completed',
        statusAfter: 'refunded',
      },
      refund: {
        stripeRefundId: 're_test_123',
        amount: 19900,
        currency: 'PLN',
        reason: 'requested_by_customer',
        status: 'succeeded',
        isFullRefund: true,
        totalRefunded: 19900,
        refundedAt: '2026-05-13T07:00:00.000Z',
        initiatedByAdminId: 'admin_123',
        refundRequestId: 'rr_123',
        source: 'api',
      },
    });

    expect(payload).toEqual({
      customer: {
        locale: 'en',
        email: 'customer@example.com',
        userId: 'user_123',
      },
      product,
      payment: {
        id: 'pay_123',
        amount: 19900,
        currency: 'PLN',
        sessionId: 'cs_test_123',
        paymentIntentId: 'pi_test_123',
        statusBefore: 'completed',
        statusAfter: 'refunded',
      },
      refund: {
        stripeRefundId: 're_test_123',
        amount: 19900,
        currency: 'PLN',
        reason: 'requested_by_customer',
        status: 'succeeded',
        isFullRefund: true,
        totalRefunded: 19900,
        refundedAt: '2026-05-13T07:00:00.000Z',
        initiatedByAdminId: 'admin_123',
        refundRequestId: 'rr_123',
        source: 'api',
      },
    });
  });

  it('buildRefundIssuedPayloadFromTransaction: refund.refund carries net/tax/vatRate from the order snapshot (partial)', async () => {
    const payload = await buildRefundIssuedPayloadFromTransaction({
      supabaseClient: mockSupabaseFor({ product: productRow, tx: { net_total: 10000, tax_total: 2300 } }),
      transaction: txRow,
      stripeRefundId: 're_1', refundAmount: 6150,
      previousRefundedAmount: 0, totalRefunded: 6150, isFullRefund: false,
      statusBefore: 'completed', statusAfter: 'completed', refundedAt: '2026-06-23T00:00:00.000Z',
      source: 'admin',
    });
    // partial half-refund of a 100+23 order → net 5000, tax 1150, rate 23 (MINOR units)
    expect(payload.refund).toMatchObject({ amount: 6150, net: 5000, tax: 1150, vatRate: 23 });
  });

  it('buildRefundIssuedPayloadFromTransaction: omits net/tax when the order has no tax snapshot', async () => {
    const payload = await buildRefundIssuedPayloadFromTransaction({
      supabaseClient: mockSupabaseFor({ product: productRow, tx: { net_total: null, tax_total: null } }),
      transaction: txRow,
      stripeRefundId: 're_1', refundAmount: 6150,
      previousRefundedAmount: 0, totalRefunded: 6150, isFullRefund: false,
      statusBefore: 'completed', statusAfter: 'completed', refundedAt: '2026-06-23T00:00:00.000Z',
      source: 'admin',
    });
    expect((payload.refund as { net?: number }).net).toBeUndefined();
    expect((payload.refund as { tax?: number }).tax).toBeUndefined();
  });

  it('carries vatExempt + taxabilityReason for an exempt order (so the credit note shows "zw.", not 0%)', async () => {
    const payload = await buildRefundIssuedPayloadFromTransaction({
      supabaseClient: mockSupabaseFor({
        product: productRow,
        tx: { net_total: 10000, tax_total: 0 },
        mainLine: { vat_exempt: true, taxability_reason: 'customer_exempt' },
      }),
      transaction: txRow,
      stripeRefundId: 're_1', refundAmount: 10000,
      previousRefundedAmount: 0, totalRefunded: 10000, isFullRefund: true,
      statusBefore: 'completed', statusAfter: 'refunded', refundedAt: '2026-06-23T00:00:00.000Z',
      source: 'admin',
    });
    expect((payload.refund as { vatExempt?: boolean }).vatExempt).toBe(true);
    expect((payload.refund as { taxabilityReason?: string }).taxabilityReason).toBe('customer_exempt');
  });

  it('omits vatExempt/taxabilityReason for a non-exempt order', async () => {
    const payload = await buildRefundIssuedPayloadFromTransaction({
      supabaseClient: mockSupabaseFor({
        product: productRow,
        tx: { net_total: 10000, tax_total: 2300 },
        mainLine: { vat_exempt: false, taxability_reason: null },
      }),
      transaction: txRow,
      stripeRefundId: 're_1', refundAmount: 6150,
      previousRefundedAmount: 0, totalRefunded: 6150, isFullRefund: false,
      statusBefore: 'completed', statusAfter: 'completed', refundedAt: '2026-06-23T00:00:00.000Z',
      source: 'admin',
    });
    expect((payload.refund as { vatExempt?: boolean }).vatExempt).toBeUndefined();
    expect((payload.refund as { taxabilityReason?: string }).taxabilityReason).toBeUndefined();
  });


});

it('does not attach credit-note VAT to a failed refund with no money returned', async () => {
  const payload = await buildRefundIssuedPayloadFromTransaction({
    supabaseClient: mockSupabaseFor({ product: productRow, tx: { net_total: 10000, tax_total: 2300 } }),
    transaction: { ...txRow, amount: failedRefund.amount, currency: failedRefund.currency },
    stripeRefundId: failedRefund.id, refundAmount: failedRefund.amount, refundStatus: failedRefund.status,
    previousRefundedAmount: failedRefund.amount, totalRefunded: 0, isFullRefund: false,
    statusBefore: 'refunded', statusAfter: 'completed', refundedAt: new Date(failedRefund.created * 1000).toISOString(), source: 'stripe_webhook',
  });
  expect(payload.refund.amount).toBe(failedRefund.amount);
  expect(payload.refund).not.toHaveProperty('net');
  expect(payload.refund).not.toHaveProperty('tax');
});

it('lets a refund receiver correlate the Sellf order number', async () => {
  const payload = await buildRefundIssuedPayloadFromTransaction({ supabaseClient: mockSupabaseFor({ product: productRow, tx: { net_total: 10000, tax_total: 2300, order_number: 1801 } }), transaction: txRow, stripeRefundId: null, refundAmount: 100, previousRefundedAmount: 0, totalRefunded: 100, isFullRefund: false, statusBefore: 'completed', statusAfter: 'partially_refunded', refundedAt: '2026-11-05T00:00:00Z', source: 'admin' });
  expect(payload.payment).toMatchObject({ id: txRow.id, orderNumber: 1801 });
});

it('names the purchased product when it was permanently deleted after the order', async () => {
  const payload = await buildRefundIssuedPayloadFromTransaction({ supabaseClient: mockSupabaseFor({ product: null, tx: { net_total: null, tax_total: null } }), transaction: { ...txRow, product_id: null, product_name: 'Archived course' }, stripeRefundId: 're_2', refundAmount: 100, previousRefundedAmount: 0, totalRefunded: 100, isFullRefund: false, statusBefore: 'completed', statusAfter: 'partially_refunded', refundedAt: '2026-11-14T00:00:00Z', source: 'admin' });
  expect(payload.product).toEqual({ id: null, name: 'Archived course' });
});

it('reads the purchase-time name from the order when the caller projection lacks it (Stripe-initiated refund)', async () => {
  const { product_name: _omit, ...stripeProjection } = { ...txRow, product_id: null, product_name: undefined };
  void _omit;
  const payload = await buildRefundIssuedPayloadFromTransaction({ supabaseClient: mockSupabaseFor({ product: null, tx: { net_total: null, tax_total: null, product_name: 'Archived course' } }), transaction: stripeProjection, stripeRefundId: 're_3', refundAmount: 100, previousRefundedAmount: 0, totalRefunded: 100, isFullRefund: false, statusBefore: 'completed', statusAfter: 'partially_refunded', refundedAt: '2026-11-14T00:00:00Z', source: 'stripe_webhook' });
  expect(payload.product).toEqual({ id: null, name: 'Archived course' });
});

it('reports the order VAT rate instead of a rate rounded from tax/net (QA4 AO-S4)', async () => {
  // 49.00 gross at 23%: net 39.84 + tax 9.16 → 916/3984 would read 22.99%.
  const payload = await buildRefundIssuedPayloadFromTransaction({
    supabaseClient: mockSupabaseFor({ product: productRow, tx: { net_total: 3984, tax_total: 916 }, mainLine: { vat_rate: 23 } }),
    transaction: { ...txRow, amount: 4900 },
    stripeRefundId: 're_vat', refundAmount: 4900, previousRefundedAmount: 0, totalRefunded: 4900, isFullRefund: true,
    statusBefore: 'completed', statusAfter: 'refunded', refundedAt: '2026-12-09T00:00:00Z', source: 'admin',
  });
  expect(payload.refund).toMatchObject({ net: 3984, tax: 916, vatRate: 23 });
});

it('keeps the blended rate for an order whose lines have different VAT rates', async () => {
  const payload = await buildRefundIssuedPayloadFromTransaction({
    supabaseClient: mockSupabaseFor({ product: productRow, tx: { net_total: 20000, tax_total: 3100 }, mainLine: { vat_rate: 23 }, bumpLines: [{ vat_rate: 8 }] }),
    transaction: { ...txRow, amount: 23100 },
    stripeRefundId: 're_mix', refundAmount: 23100, previousRefundedAmount: 0, totalRefunded: 23100, isFullRefund: true,
    statusBefore: 'completed', statusAfter: 'refunded', refundedAt: '2026-12-09T00:00:00Z', source: 'admin',
  });
  expect(payload.refund.vatRate).toBe(15.5);
});

it('names the subscription of a refunded renewal and keeps the invoice out of sessionId (QA4 AO-S3)', async () => {
  const payload = await buildRefundIssuedPayloadFromTransaction({
    supabaseClient: mockSupabaseFor({
      product: productRow,
      tx: { net_total: null, tax_total: null, subscription_id: 'sub-row-1', stripe_invoice_id: 'in_renewal' },
      subscription: { stripe_subscription_id: 'sub_123', stripe_customer_id: 'cus_123' },
    }),
    transaction: { ...txRow, session_id: 'in_renewal', stripe_payment_intent_id: 'pi_renewal' },
    stripeRefundId: 're_sub', refundAmount: 100, previousRefundedAmount: 0, totalRefunded: 100, isFullRefund: false,
    statusBefore: 'completed', statusAfter: 'partially_refunded', refundedAt: '2026-12-09T00:00:00Z', source: 'admin',
  });
  expect(payload.payment).toMatchObject({ sessionId: null, stripeInvoiceId: 'in_renewal', paymentIntentId: 'pi_renewal' });
  expect(payload.subscription).toEqual({ id: 'sub-row-1', stripeSubscriptionId: 'sub_123', stripeCustomerId: 'cus_123' });
});

it('keeps a one-time refund free of subscription fields and keeps its Checkout session', async () => {
  const payload = await buildRefundIssuedPayloadFromTransaction({
    supabaseClient: mockSupabaseFor({ product: productRow, tx: { net_total: null, tax_total: null } }),
    transaction: txRow, stripeRefundId: 're_one', refundAmount: 100, previousRefundedAmount: 0, totalRefunded: 100,
    isFullRefund: false, statusBefore: 'completed', statusAfter: 'partially_refunded', refundedAt: '2026-12-09T00:00:00Z', source: 'admin',
  });
  expect(payload.payment.sessionId).toBe('cs_1');
  expect(payload).not.toHaveProperty('subscription');
  expect(payload.payment).not.toHaveProperty('stripeInvoiceId');
});

it('reports 23 for a subscription refund, whose order has no line rows to read the rate from', async () => {
  const payload = await buildRefundIssuedPayloadFromTransaction({
    supabaseClient: mockSupabaseFor({ product: productRow, tx: { net_total: 3984, tax_total: 916 } }),
    transaction: { ...txRow, amount: 4900 },
    stripeRefundId: 're_vat2', refundAmount: 4900, previousRefundedAmount: 0, totalRefunded: 4900, isFullRefund: true,
    statusBefore: 'completed', statusAfter: 'refunded', refundedAt: '2026-12-09T00:00:00Z', source: 'admin',
  });
  expect(payload.refund.vatRate).toBe(23);
});

describe('refund initiator recorded on the Stripe refund (QA4 AF-S7)', () => {
  const admin = '11111111-1111-4111-8111-111111111111';
  const request = '22222222-2222-4222-8222-222222222222';
  it.each([
    [{ sellf_refund_source: 'api', refunded_by: admin }, { source: 'api', initiatedByAdminId: admin }],
    [{ sellf_refund_source: 'admin', refunded_by: admin }, { source: 'admin', initiatedByAdminId: admin }],
    [{ refund_request_id: request, refunded_by: admin }, { source: 'refund_request', initiatedByAdminId: admin, refundRequestId: request }],
    [{ sellf_refund_source: 'duplicate_payment', sellf_payment_attempt: 'attempt-1' }, { source: 'duplicate_payment' }],
    [{}, { source: 'stripe_webhook' }],
    [{ sellf_refund_source: 'evil', refunded_by: 'not-a-uuid' }, { source: 'stripe_webhook' }],
  ])('reads %j as %j', (metadata, expected) => {
    expect(refundInitiatorFromStripe({ metadata } as never)).toEqual(expected);
  });
});

it('gives a bank transfer refund the listed reason and status version 1, like a Stripe refund.issued', async () => {
  const supabase = mockSupabaseFor({ product: productRow, tx: { ...txRow, stripe_payment_intent_id: null, net_total: null, tax_total: null } as never });
  const payload = await buildTransferRefundIssuedPayload(supabase, {
    transactionId: 'pay_1', transferRefundId: 'tr_1',
    refund: {
      amount: 12300, currency: 'PLN', reason: 'requested_by_customer', previousRefundedAmount: 0, totalRefunded: 12300,
      isFullRefund: true, statusBefore: 'completed', statusAfter: 'refunded', refundedAt: '2026-12-14T10:00:00Z',
      initiatedByAdminId: 'admin_1', refundRequestId: 'rq_1', source: 'refund_request',
    },
  });
  expect(payload.refund).toMatchObject({ method: 'bank_transfer', transferRefundId: 'tr_1', reason: 'requested_by_customer', status: 'succeeded', statusVersion: 1 });
});
