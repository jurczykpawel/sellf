/** A key changed in the panel reaches the other app processes within a minute. */
import Stripe from 'stripe';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { getStripeServer, invalidateStripeCache } from '@/lib/stripe/server';

const h = vi.hoisted(() => ({ key: 'sk_test_old', fails: false }));
vi.mock('stripe', async (importOriginal) => {
  const { default: StripeClient } = await importOriginal<typeof import('stripe')>();
  return { default: vi.fn(StripeClient) };
});
vi.mock('@/lib/stripe/internal-config', () => ({
  getDecryptedStripeKeyInternal: async (_: string, onFail: () => void) => {
    if (h.fails) {
      onFail();
      return null;
    }
    return h.key;
  },
  getDecryptedWebhookSecretInternal: async () => null,
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('STRIPE_SECRET_KEY', '');
  h.key = 'sk_test_old';
  h.fails = false;
});

afterEach(() => {
  invalidateStripeCache();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it('uses the new key within a minute', async () => {
  const initial = await getStripeServer();
  expect(Stripe).toHaveBeenLastCalledWith('sk_test_old', expect.any(Object));
  h.key = 'sk_test_new';
  vi.advanceTimersByTime(60_000);
  expect(await getStripeServer()).not.toBe(initial);
  expect(Stripe).toHaveBeenLastCalledWith('sk_test_new', expect.any(Object));
});

it('keeps the running client while the database cannot be read', async () => {
  const initial = await getStripeServer();
  expect(Stripe).toHaveBeenLastCalledWith('sk_test_old', expect.any(Object));
  h.fails = true;
  vi.advanceTimersByTime(60_000);
  expect(await getStripeServer()).toBe(initial);
});
