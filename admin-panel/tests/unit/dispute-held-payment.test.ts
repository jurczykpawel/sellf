/** A dispute on a held payment without an order is acknowledged like its refund (W362r), not retried for days. */
import { describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import type { createAdminClient } from '@/lib/supabase/admin';

const lookup = vi.hoisted(() => ({ transaction: null as Record<string, unknown> | null }));
const pending = vi.hoisted(() => vi.fn(async () => ({ processed: false, message: 'Local payment awaiting storage' })));
vi.mock('@/lib/services/transaction-lookup', () => ({ findTransactionByOrderId: async () => lookup.transaction }));
vi.mock('@/lib/stripe/pending-payment', () => ({ pendingPaymentResult: pending }));

import { handleChargeDispute } from '@/app/api/webhooks/stripe/dispute-handlers';

const dispute = { id: 'dp_held', charge: 'ch_held', status: 'needs_response', created: 1 } as Stripe.Dispute;
const stripe = { charges: { retrieve: async () => ({ id: 'ch_held', payment_intent: 'pi_held', amount_refunded: 0 }) } } as unknown as Stripe;

/** record_held_payment_dispute records the dispute only on a held record without an order. */
function dbWithRecord(details: Record<string, unknown> | null) {
  return { rpc: async () => ({ data: Boolean(details && details.order_number == null), error: null }) } as unknown as ReturnType<typeof createAdminClient>;
}

describe('dispute on a held payment', () => {
  it.each([null, { status: 'pending' }])('acknowledges a held payment without an order (transaction %j)', async (transaction) => {
    lookup.transaction = transaction && { id: 't', order_number: 1, product_id: 'p', session_id: null, refunded_amount: 0, ...transaction };
    const result = await handleChargeDispute(dispute, dbWithRecord({ reason: 'product_deleted', order_number: null }), stripe, false);
    expect(result.processed).toBe(true);
    expect(pending).not.toHaveBeenCalled();
  });

  it('keeps waiting for a payment that has no held record', async () => {
    lookup.transaction = null;
    const result = await handleChargeDispute(dispute, dbWithRecord(null), stripe, false);
    expect(result).toEqual({ processed: false, message: 'Local payment awaiting storage' });
  });
});
