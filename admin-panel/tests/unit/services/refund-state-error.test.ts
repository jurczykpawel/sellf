/** A refund state the database refuses names the database answer, so the retried delivery can be diagnosed. */
import { expect, it } from 'vitest';
import { emitRefundIssuedWebhook } from '@/lib/services/refund-webhook-payload';

it('names the database answer when the refund state cannot be recorded', async () => {
  const supabaseClient = { rpc: async () => ({ data: null, error: { message: 'Refund binding does not match' } }) };
  await expect(emitRefundIssuedWebhook({
    supabaseClient: supabaseClient as never, stripeRefundId: 're_1', refundAmount: 100, refundCurrency: 'pln', refundStatus: 'succeeded',
    transaction: { id: 'tx-1', currency: 'PLN' } as never, previousRefundedAmount: 0, totalRefunded: 100, isFullRefund: false,
    statusBefore: 'completed', statusAfter: 'partially_refunded', refundedAt: new Date().toISOString(), source: 'admin',
  } as never)).rejects.toThrow('Could not record refund state: Refund binding does not match');
});
