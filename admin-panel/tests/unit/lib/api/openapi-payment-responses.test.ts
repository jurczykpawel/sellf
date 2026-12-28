import { randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { buildOpenApiSpec } from '@/lib/api/openapi/spec';
import { PATCH as metadata } from '@/app/api/v1/payments/[id]/route';
import { POST as refund } from '@/app/api/v1/payments/[id]/refund/route';
import { POST as paid } from '@/app/api/v1/payments/[id]/mark-paid/route';
import { POST as cancel } from '@/app/api/v1/payments/[id]/cancel/route';
import { POST as invoice } from '@/app/api/v1/payments/[id]/invoice/route';
import { POST as issued } from '@/app/api/v1/payments/[id]/invoice-issued/route';
import { GET as preview } from '@/app/api/v1/payments/[id]/late-transfer-preview/route';
import { GET as stats } from '@/app/api/v1/payments/stats/route';
import { GET as detail, PATCH as review } from '@/app/api/v1/refund-requests/[id]/route';

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), issueRefund: vi.fn(), fulfillTransfer: vi.fn() }));
vi.mock('@/lib/api', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/api')>(), authenticate: mocks.authenticate }));
vi.mock('@/lib/refunds/issue', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/refunds/issue')>(), issueRefund: mocks.issueRefund }));
vi.mock('@/lib/supabase/admin', () => ({ createPlatformClient: () => ({ from: () => ({ insert: vi.fn() }) }) }));
vi.mock('@/lib/orders/bank-transfer-service', () => ({ fulfillTransfer: mocks.fulfillTransfer, dispatchTransferEvent: vi.fn() }));
vi.mock('@/lib/orders/transfer-mail', () => ({ sendOrderNotice: vi.fn() }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: vi.fn() }));
vi.mock('@/lib/invoicing/request', () => ({ requestInvoice: async () => ({ success: true }) }));
vi.mock('@/lib/rate-limiting', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));

const spec = buildOpenApiSpec();
const ajv = new Ajv2020({ strict: false });
const id = randomUUID();
const now = new Date().toISOString();
const transaction = { id, amount: 500, currency: 'PLN', status: 'cancelled', payment_provider: 'bank_transfer',
  product_id: randomUUID(), customer_email: id + '@example.test', stripe_payment_intent_id: null, created_at: now };
const row = { id, product_id: transaction.product_id, user_id: null, transaction_id: id, customer_email: transaction.customer_email,
  requested_amount: 100, currency: 'PLN', reason: null, status: 'pending', admin_id: null, admin_response: null,
  processed_at: null, created_at: now, updated_at: now, product: null, transaction };
const summary = { total_transactions: 1, total_revenue: 500, today_revenue: 0, this_month_revenue: 0, refunded_amount: 0,
  pending_count: 0, total_revenue_by_currency: { PLN: 500 }, today_revenue_by_currency: {}, this_month_revenue_by_currency: {},
  refunded_amount_by_currency: {}, by_currency: { PLN: { total_revenue: 500, transaction_count: 1 } } };

beforeEach(() => {
  const from = (table: string) => ({
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    single: async () => ({ data: table === 'refund_requests' ? row : transaction }),
    maybeSingle: async () => ({ data: null }),
    data: [{ item_type: 'main_product', unit_price: 500, session_id: null }],
  });
  const results: Record<string, unknown> = {
    admin_bank_transfer_order: { success: true, invoice_correction_required: true },
    merge_order_metadata: { id, metadata: { note: 'ok' }, updated_at: now },
    decide_refund_request: [row], get_payment_summary: summary,
  };
  const rpc = async (name: string) => ({ data: results[name] });
  mocks.authenticate.mockResolvedValue({ supabase: { from, rpc }, method: 'api_key', apiKey: { id }, admin: { userId: id }, scopes: ['refund-requests:read'] });
});

type Operation = { operationId: string; responses: { 200: { content: { 'application/json': {
  schema: { properties: { data: { $ref?: string } } }
} } } } };
const cases = [
  ['update_payment_metadata', metadata, { metadata: { note: 'ok' } }, 'metadata'],
  ['refund_payment', refund, { amount: 100 }, 'refund'],
  ['mark_payment_paid', paid, { amount: 500, paidAt: now }, 'success'],
  ['cancel_payment', cancel, { reason: 'duplicate' }, 'success'],
  ['issue_payment_invoice', invoice, {}, 'view_url'],
  ['mark_payment_invoice_issued', issued, {}, 'success'],
  ['get_late_transfer_preview', preview, undefined, 'seats'],
  ['get_payment_stats', stats, undefined, 'by_currency'],
  ['get_refund_request', detail, undefined, 'transaction'],
  ['review_refund_request', review, { action: 'reject' }, 'status'],
] as const;

it.each(cases)('%s publishes fields and requires them on real 200 responses', async (name, handler, input, required) => {
  const [path, method, op] = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods as Record<string, Operation>).map(([method, op]) => [path, method, op] as const))
    .find(([, , op]) => op.operationId === name)!;
  const schema = op.responses[200].content['application/json'].schema;
  const ref = schema.properties.data.$ref;
  expect(ref).toBeDefined();
  const fields = spec.components.schemas[ref!.split('/').pop()!].properties;
  expect(fields).toHaveProperty(required);
  const validate = ajv.compile({ ...schema, components: spec.components });
  for (const retry of name === 'refund_payment' || name === 'mark_payment_paid' ? [false, true] : [false]) {
    if (handler === paid && retry) mocks.fulfillTransfer.mockRejectedValueOnce(new Error('deferred'));
    if (handler === refund) mocks.issueRefund.mockResolvedValueOnce({ ok: true, recorded: true, method: 'stripe',
      replayed: retry, paymentStatus: 'partially_refunded', totalRefunded: 100,
      refund: { id, amount: 100, currency: 'pln', status: 'succeeded', reason: null } });
    const request = new NextRequest('http://localhost/api/v1' + path.replace('{id}', id), {
      method: method.toUpperCase(), headers: { 'content-type': 'application/json', 'Idempotency-Key': id }, body: JSON.stringify(input),
    });
    const response = await handler(request, { params: Promise.resolve({ id }) });
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(validate(body), ajv.errorsText(validate.errors)).toBe(true);
    if (handler === refund) expect(body.data.idempotent_replay).toBe(retry || undefined);
    if (handler === paid) expect('warning' in body.data).toBe(retry);
    if (handler === cancel) expect(body.data.invoiceCorrectionRequired).toBe(true);
    if (handler === preview) expect(body.data).toMatchObject({ seats: null, coupon: null });
    if (handler === detail) expect(body.data).toMatchObject({ customer_email: null, transaction: { customer_email: null } });
    delete body.data[required];
    expect(validate(body)).toBe(false);
  }
});
