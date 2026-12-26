/** A key changed in the panel reaches the other app processes within a minute; a database blip keeps the running one. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ key: 'sk_test_old' as string | null, fails: false }));
vi.mock('@/lib/stripe/internal-config', () => ({
  getDecryptedStripeKeyInternal: async (_: string, onFail: () => void) => { if (h.fails) { onFail(); return null; } return h.key; },
  getDecryptedWebhookSecretInternal: async () => null,
}));
import { getStripeServer, invalidateStripeCache } from '@/lib/stripe/server';

const keyOf = async () => (await getStripeServer() as unknown as { _authenticator: { _apiKey: string } })._authenticator._apiKey;
beforeEach(() => { vi.useFakeTimers(); vi.stubEnv('STRIPE_SECRET_KEY', ''); h.key = 'sk_test_old'; h.fails = false; invalidateStripeCache(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it('uses the new key within a minute', async () => {
  expect(await keyOf()).toBe('sk_test_old');
  h.key = 'sk_test_new';
  vi.advanceTimersByTime(60_000);
  expect(await keyOf()).toBe('sk_test_new');
});

it('keeps the running key while the database cannot be read', async () => {
  expect(await keyOf()).toBe('sk_test_old');
  h.fails = true;
  vi.advanceTimersByTime(60_000);
  expect(await keyOf()).toBe('sk_test_old');
});
