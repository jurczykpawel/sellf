/** A stored webhook secret belongs to the env key it was saved with. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ row: {} as Record<string, unknown>, endpoints: [] as string[], saved: [] as Record<string, unknown>[] }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => {
  const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: state.row, error: null }), maybeSingle: async () => ({ data: state.row, error: null }) };
  return { from: () => chain, rpc: async (_: string, args: Record<string, unknown>) => { state.saved.push(args); return { data: {}, error: null }; } };
} }));
vi.mock('@/lib/services/secret-encryption', () => ({ decryptSecret: async () => 'whsec_stored', encryptSecret: vi.fn() }));
vi.mock('stripe', async (original) => ({ default: class {
  static errors = (await original<typeof import('stripe')>()).default.errors;
  webhookEndpoints = { retrieve: async (id: string) => { if (!state.endpoints.includes(id)) throw new Error('No such webhook endpoint'); return { id }; } };
} }));
vi.mock('@/lib/stripe/key-permissions', async (original) => ({ ...(await original<object>()), checkStripeKeyPermissions: async () => ({ allGranted: true, uncheckedPermissions: [] }) }));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminAuth: async (fn: (c: unknown) => unknown) => fn({ user: { id: 'admin' } }), withAdminClient: vi.fn() }));
vi.mock('@/lib/rate-limiting', async (original) => ({ ...(await original<object>()), checkRateLimit: async () => true }));

import { getDecryptedWebhookSecretInternal } from '@/lib/stripe/internal-config';
import { recheckStripeKeyPermissions } from '@/lib/actions/stripe-config';

const OLD = 'sk_test_oldoldoldAAAA', NEW = 'sk_test_newnewnewBBBB';
const sentinel = (key: string | null) => ({
  encrypted_key: 'env_config_sentinel', encryption_iv: 'env_config_sentinel', encryption_tag: 'env_config_sentinel',
  key_prefix: key ? key.slice(0, 8) : 'env_', key_last_4: key ? key.slice(-4) : 'env_', webhook_endpoint_id: 'we_1',
  webhook_signing_secret_enc: 'x', webhook_signing_iv: 'y', webhook_signing_tag: 'z',
});
beforeEach(() => { state.row = sentinel(OLD); state.endpoints = []; state.saved = []; vi.stubEnv('STRIPE_SECRET_KEY', OLD); });

describe('stored webhook secret with an env key', () => {
  it('is used with the key it was saved with, and on a row that names no key', async () => {
    expect(await getDecryptedWebhookSecretInternal('test')).toBe('whsec_stored');
    state.row = sentinel(null);
    expect(await getDecryptedWebhookSecretInternal('test')).toBe('whsec_stored');
  });
  it('is not used with another key', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', NEW);
    expect(await getDecryptedWebhookSecretInternal('test')).toBeNull();
  });
  it('stays after "check again" when the new key finds the endpoint (same account)', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', NEW);
    state.endpoints = ['we_1'];
    await recheckStripeKeyPermissions('env');
    expect(state.saved[0]).toMatchObject({ p_seen_endpoint_id: 'we_1', p_key_last_4: 'BBBB' });
  });
  it('is dropped by "check again" when the new key does not find the endpoint', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', NEW);
    await recheckStripeKeyPermissions('env');
    expect(state.saved[0].p_seen_endpoint_id).toBeUndefined();
  });
  it('stays after "check again" with the same key, whatever Stripe lets the key read', async () => {
    await recheckStripeKeyPermissions('env');
    expect(state.saved[0]).toMatchObject({ p_seen_endpoint_id: 'we_1' });
  });
});
