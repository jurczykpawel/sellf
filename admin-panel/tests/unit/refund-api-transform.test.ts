import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { buildOpenApiSpec } from '@/lib/api/openapi/spec';
import { transformRefundRequestListItem } from '@/lib/refunds/api-transform';

describe('refund request API transforms', () => {
  it('exposes product_name and purchase_date expected by the admin table', () => {
    const transformed = transformRefundRequestListItem({
      id: 'refund-1',
      user_id: 'user-1',
      product_id: 'product-1',
      transaction_id: 'transaction-1',
      customer_email: 'buyer@example.com',
      requested_amount: 4900,
      currency: 'PLN',
      reason: 'Changed my mind',
      status: 'pending',
      admin_response: null,
      processed_at: null,
      created_at: '2026-05-08T10:00:00.000Z',
      updated_at: '2026-05-08T10:00:00.000Z',
      product: {
        id: 'product-1',
        name: 'Test Product',
        slug: 'test-product',
      },
      transaction: {
        id: 'transaction-1',
        customer_email: 'buyer@example.com',
        amount: 4900,
        currency: 'PLN',
        created_at: '2026-05-07T09:30:00.000Z',
      },
    });

    expect(transformed.product_name).toBe('Test Product');
    expect(transformed.purchase_date).toBe('2026-05-07T09:30:00.000Z');
  });
});

describe('refund request list contract', () => {
  const spec = buildOpenApiSpec();
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const op = (spec.paths as Record<string, Record<string, { responses: Record<string, { content?: Record<string, { schema: unknown }> }> }>>)['/refund-requests'].get;
  const listSchema = op.responses['200'].content!['application/json'].schema;
  const validate = ajv.compile({ ...(listSchema as object), components: spec.components } as object);

  const row = (transaction: Record<string, unknown> | null) => transformRefundRequestListItem({
    id: '11111111-1111-4111-8111-111111111111', user_id: null, product_id: '22222222-2222-4222-8222-222222222222',
    transaction_id: '33333333-3333-4333-8333-333333333333', customer_email: 'buyer@example.com', requested_amount: 1500,
    currency: 'PLN', reason: null, status: 'pending', admin_response: null, processed_at: null,
    created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z',
    product: { id: '22222222-2222-4222-8222-222222222222', name: 'Course', slug: 'course' },
    transaction: transaction as never,
  });

  it('publishes the decision fields the panel and integrators read (refund method, refundable and approval amounts)', () => {
    const transformed = row({ id: '33333333-3333-4333-8333-333333333333', customer_email: 'buyer@example.com', amount: 5000,
      currency: 'PLN', created_at: '2026-11-30T10:00:00.000Z', payment_provider: 'stripe', stripe_payment_intent_id: 'pi_1',
      refunded_amount: 1000, refund_id: 're_1', refund_status: 'failed' });
    expect(transformed).toMatchObject({ refund_method: 'stripe', refundable_amount: 4000, approval_amount: 1500, failed_refund_id: 're_1' });
    expect(validate({ data: [transformed], pagination: { cursor: null, next_cursor: null, has_more: false, limit: 50 } }), JSON.stringify(validate.errors)).toBe(true);
    const item = (spec.components.schemas as Record<string, { properties?: Record<string, unknown> }>).list_refund_requests_response;
    expect(Object.keys(item?.properties ?? {})).toEqual(expect.arrayContaining(['refund_method', 'refundable_amount', 'approval_amount', 'failed_refund_id']));
  });

  it('conforms without a transaction (all decision fields null)', () => {
    expect(validate({ data: [row(null)], pagination: { cursor: null, next_cursor: null, has_more: false, limit: 50 } }), JSON.stringify(validate.errors)).toBe(true);
  });
});
