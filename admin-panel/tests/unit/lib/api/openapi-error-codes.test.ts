/** Operation descriptions name the refusal codes a client can act on. */
import { describe, expect, it } from 'vitest';
import { API_OPERATIONS } from '@/lib/api/openapi/operations';

const expected: Record<string, string[]> = {
  refund_payment: ['idempotency_key_reused', 'request_in_progress', 'bank_transfer_not_confirmed', 'external_refund_not_confirmed', 'already_refunded', '409'],
  review_refund_request: ['amount_exceeds_refundable', 'payment_not_refundable', 'request_not_open', 'bank_transfer_not_confirmed', 'external_refund_not_confirmed'],
  mark_payment_paid: ['order_not_awaiting_payment', 'amount_mismatch', 'oversold_confirmation_required'],
  create_webhook: ['credentials_in_url'],
  update_webhook: ['credentials_in_url'],
  update_product: ['status'],
  get_coupon_stats: ['total_discount_by_currency', 'amount_by_currency'],
};

describe('OpenAPI refusal codes', () => {
  it.each(Object.entries(expected))('%s names %j', (operationId, codes) => {
    const operation = API_OPERATIONS.find(op => op.operationId === operationId);
    expect(operation, operationId).toBeTruthy();
    for (const code of codes) expect(operation!.description ?? '', `${operationId}: ${code}`).toContain(code);
  });
});
