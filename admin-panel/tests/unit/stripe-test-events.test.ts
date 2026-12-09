import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

const list = vi.fn();
vi.mock('node:child_process', () => ({ spawnSync: () => ({ status: 0, stdout: '', stderr: '' }) }));
vi.mock('stripe', () => ({ default: class { events = { list }; } }));

const event = (id: string, session: string): Stripe.Event => ({ id, data: { object: {
  id: session, amount_total: 4499, metadata: { product_id: 'product-1' }, customer_details: { email: 'buyer@example.com' },
} } } as unknown as Stripe.Event);

describe('paidCheckoutEvent', () => {
  beforeEach(() => {
    list.mockReset();
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_unit');
  });

  it('returns the payment it triggered, not an earlier payment for the same product still in the listing', async () => {
    const { paidCheckoutEvent } = await import('../helpers/stripe-test-events');
    const first = event('evt_first', 'cs_first'), second = event('evt_second', 'cs_second');
    list.mockResolvedValueOnce({ data: [first] });
    expect((await paidCheckoutEvent('product-1', 'buyer@example.com', 4499)).id).toBe('evt_first');

    // Stripe has not listed the second payment yet; the first one is still inside the time window.
    list.mockResolvedValueOnce({ data: [first] }).mockResolvedValueOnce({ data: [second, first] });
    expect((await paidCheckoutEvent('product-1', 'buyer@example.com', 4499)).id).toBe('evt_second');
  });
});
