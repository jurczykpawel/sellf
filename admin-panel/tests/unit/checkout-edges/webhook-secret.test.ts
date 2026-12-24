/** A stored webhook secret belongs to the env key it was saved with. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ row: {} as Record<string, unknown>, endpoints: [] as string[], saved: [] as Record<string, unknown>[], asked: 0, renamed: [] as unknown[] }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => {
  const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: state.row, error: null }), update: (values: unknown) => { state.renamed.push(values); return chain; }, maybeSingle: async () => ({ data: state.row, error: null }) };
  return { from: () => chain, rpc: async (_: string, args: Record<string, unknown>) => { state.saved.push(args); return { data: {}, error: null }; } };
} }));
vi.mock('@/lib/services/secret-encryption', () => ({ decryptSecret: async () => 'whsec_stored', encryptSecret: vi.fn() }));
vi.mock('stripe', async (original) => {
  const { errors } = (await original<typeof import('stripe')>()).default;
  return { default: class {
    static errors = errors;
    constructor() {
      // Every other resource answers, so a permission check finds the key able to do everything.
      const anything: unknown = new Proxy(async () => ({ data: [] }), { get: (_, name) => (name === 'then' ? undefined : anything) });
      return new Proxy(this, { get: (fake, name) => (name in fake ? fake[name as keyof typeof fake] : anything) });
    }
    webhookEndpoints = { list: async () => ({ data: [] }), retrieve: async (id: string) => { state.asked++; if (!state.endpoints.includes(id)) throw new Error('No such webhook endpoint'); return { id }; } };
  } };
});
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
let row = 0;
beforeEach(() => { state.row = { ...sentinel(OLD), id: `row_${++row}` }; state.endpoints = []; state.saved = []; state.asked = 0; state.renamed = []; vi.stubEnv('STRIPE_SECRET_KEY', OLD); });

describe('stored webhook secret with an env key', () => {
  it('is used with the key it was saved with, and on a row that names no key', async () => {
    expect(await getDecryptedWebhookSecretInternal('test')).toBe('whsec_stored');
    state.row = { ...sentinel(null), id: 'legacy' };
    expect(await getDecryptedWebhookSecretInternal('test')).toBe('whsec_stored');
  });
  it('keeps working after a key change on the same account, without any click', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', NEW);
    state.endpoints = ['we_1'];
    expect(await getDecryptedWebhookSecretInternal('test')).toBe('whsec_stored');
    expect(state.renamed).toEqual([{ key_prefix: 'sk_test_', key_last_4: 'BBBB' }]);
  });
  it('is not used with a key of another account, which is asked once a minute', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', NEW);
    expect(await getDecryptedWebhookSecretInternal('test')).toBeNull();
    expect(await getDecryptedWebhookSecretInternal('test')).toBeNull();
    expect(state.asked).toBe(1);
    expect(state.renamed).toEqual([]);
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
