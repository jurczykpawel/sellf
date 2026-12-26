/** A failed start of the Stripe client is tried again on the next request. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ error: null as null | { code: string; message: string } }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => {
  const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: null, error: db.error ?? { code: 'PGRST116', message: 'no rows' } }) };
  return { from: () => chain };
} }));

import { getStripeServer, invalidateStripeCache } from '@/lib/stripe/server';

beforeEach(() => { invalidateStripeCache(); db.error = null; vi.stubEnv('STRIPE_SECRET_KEY', ''); vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('Stripe client start', () => {
  it('works on the next request after a failed one', async () => {
    await expect(getStripeServer()).rejects.toThrow(/not configured/);
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_retry');
    await expect(getStripeServer()).resolves.toBeTruthy();
  });
  it('names a database failure as such, not as a missing key', async () => {
    db.error = { code: '57P01', message: 'terminating connection' };
    await expect(getStripeServer()).rejects.toThrow(/could not be read/);
  });
});
