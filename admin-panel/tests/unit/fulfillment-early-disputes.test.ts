/**
 * After completion, disputes opened before the order existed are applied and notified (fulfill-paid-order.ts). A
 * dispute recorded on a held payment is already applied by the completion RPC (held-payment-dispute-completion
 * integration test); here it is notified even when Stripe's dispute list misses it, and a failure is only logged,
 * so it never keeps the order pending.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

const handle = vi.hoisted(() => vi.fn(async () => ({ processed: true, message: 'ok' })));
vi.mock('@/app/api/webhooks/stripe/dispute-handlers', () => ({ handleChargeDispute: handle }));

import { reconcileEarlyDisputes } from '@/lib/services/fulfill-paid-order';

function dbWithRecord(details: Record<string, unknown> | null) {
  const chain = { eq: () => chain, maybeSingle: async () => ({ data: details && { details }, error: null }) };
  return { from: () => ({ select: () => chain }) } as never;
}
const recorded = { order_number: 12, disputes: { dp_rec: { id: 'dp_rec', status: 'needs_response', closed: false } } };
beforeEach(() => { handle.mockClear(); });

describe('early disputes at completion', () => {
  it('applies a dispute recorded on the held payment that Stripe does not list', async () => {
    const stripe = { disputes: { list: async () => ({ data: [] }), retrieve: vi.fn(async (id: string) => ({ id })) } } as unknown as Stripe;
    await reconcileEarlyDisputes(stripe, dbWithRecord(recorded), 'pi_1');
    expect(handle).toHaveBeenCalledTimes(1);
    expect(handle.mock.calls[0][0]).toEqual({ id: 'dp_rec' });
  });

  it('only logs a failure for a recorded dispute (the completion already applied it)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = { disputes: { list: async () => { throw new Error('Stripe down'); } } } as unknown as Stripe;
    await expect(reconcileEarlyDisputes(failing, dbWithRecord(recorded), 'pi_1')).resolves.toBeUndefined();
    const listed = { disputes: { list: async () => ({ data: [{ id: 'dp_rec' }] }) } } as unknown as Stripe;
    handle.mockResolvedValueOnce({ processed: false, message: 'Dispute state unavailable' });
    await expect(reconcileEarlyDisputes(listed, dbWithRecord(recorded), 'pi_1')).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('only logs a failure when nothing was recorded (the 500 answer makes Stripe redeliver)', async () => {
    const failing = { disputes: { list: async () => { throw new Error('Stripe down'); } } } as unknown as Stripe;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(reconcileEarlyDisputes(failing, dbWithRecord(null), 'pi_1')).resolves.toBeUndefined();
    log.mockRestore();
  });
});
