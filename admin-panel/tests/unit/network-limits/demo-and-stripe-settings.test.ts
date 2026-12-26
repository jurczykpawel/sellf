/** The public demo calls Stripe for nobody, and Stripe settings actions trust the session, not the input. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  stripeCalls: 0, storedKey: 'sk_test_old' as string | null, deleted: [] as string[], written: [] as Record<string, unknown>[], selected: [] as string[],
}));
vi.mock('stripe', () => {
  class FakeStripe {
    static errors = { StripeAuthenticationError: class {}, StripePermissionError: class {}, StripeAPIError: class {} };
    constructor(public key: string) {
      const call = () => { h.stripeCalls++; return Promise.resolve({ id: 'acct_1', data: [] }); };
      const resource: object = new Proxy({}, { get: () => call });
      return new Proxy(this, { get: (target, name) => (name === 'key' ? key : new Proxy(resource, { get: (_, method) => method === 'then' ? undefined : typeof method === 'string' && ['list', 'retrieve'].includes(method) ? call : resource })) });
    }
  }
  return { default: FakeStripe };
});
const query = () => {
  const row = { id: 1, mode: 'test', key_last_4: '1234', key_prefix: 'sk_test_', encrypted_key: 'SECRET' };
  let columns = '*';
  const projected = () => columns === '*' ? row : Object.fromEntries(columns.split(',').map(c => [c.trim(), (row as Record<string, unknown>)[c.trim()] ?? null]));
  const chain: Record<string, unknown> = {
    select: (c?: string) => { if (c) { columns = c; h.selected.push(c); } return chain; },
    update: (values: Record<string, unknown>) => { h.written.push(values); return chain; },
    delete: () => ({ eq: (_: string, id: string) => { h.deleted.push(id); h.storedKey = null; return Promise.resolve({ error: null }); } }),
    eq: () => chain,
    order: () => Promise.resolve({ data: [projected()], error: null }),
    single: () => Promise.resolve({ data: { ...row, user_id: 'admin-1', stripe_pmc_last_synced: new Date().toISOString(), available_payment_methods: [] }, error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null }),
  };
  return chain;
};
const adminId = vi.hoisted(() => ({ value: '' }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: query }), createPlatformClient: () => ({ rpc: async () => ({ data: true, error: null }) }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: adminId.value } }, error: null }) }, from: query }) }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: async () => undefined }));
vi.mock('@/lib/stripe/internal-config', () => ({ ENV_CONFIG_SENTINEL: 'env', getDecryptedStripeKeyInternal: async () => h.storedKey, getStripeConfigReadability: async () => ({}) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
const limited = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('@/lib/rate-limiting', async original => {
  const actual = await original<typeof import('@/lib/rate-limiting')>();
  const counts = new Map<string, number>();
  return { ...actual, checkRateLimit: async (action: string, max: number, minutes: number, user?: string) => {
    limited.calls.push([action, max, minutes, user]);
    const key = `${action}:${user}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts.get(key)! <= max;
  } };
});

import { deleteStripeConfig, listStripeConfigs, testStripeKeyConnection, validateStripeKey, verifyStripeKeyPermissions } from '@/lib/actions/stripe-config';
import { getStripePaymentMethodConfigsCached, refreshStripePaymentMethodConfigs, resetToRecommendedConfig, updatePaymentMethodConfig } from '@/lib/actions/payment-config';
import { getStripeServer, invalidateStripeCache } from '@/lib/stripe/server';

const KEY = `sk_test_${'a'.repeat(40)}`;
beforeEach(() => {
  Object.assign(h, { stripeCalls: 0, storedKey: 'sk_test_old', deleted: [], written: [], selected: [] });
  adminId.value = crypto.randomUUID();
  limited.calls = [];
  vi.stubEnv('DEMO_MODE', 'false');
  invalidateStripeCache();
});
afterEach(() => vi.unstubAllEnvs());

describe('public demo', () => {
  beforeEach(() => vi.stubEnv('DEMO_MODE', 'true'));

  it.each([
    ['connection test', () => testStripeKeyConnection(KEY)],
    ['permission check', () => verifyStripeKeyPermissions(KEY)],
    ['key validation', () => validateStripeKey(KEY, 'test')],
    ['payment method refresh', () => refreshStripePaymentMethodConfigs()],
  ])('refuses the %s without calling Stripe', async (_, action) => {
    expect(await action()).toMatchObject({ success: false, errorCode: 'DEMO_MODE' });
    expect(h.stripeCalls).toBe(0);
  });

  it('serves cached payment methods when a refresh is forced', async () => {
    expect(await getStripePaymentMethodConfigsCached(true)).toMatchObject({ success: true, cached: true });
    expect(h.stripeCalls).toBe(0);
  });
});

describe('Stripe key wizard of a shop', () => {
  it('passes validation three times in a row', async () => {
    for (let i = 0; i < 6; i++) expect((await validateStripeKey(KEY, 'test')).data?.isValid).toBe(true);
  });

  it.each([
    ['connection test', () => testStripeKeyConnection(KEY)],
    ['permission check', () => verifyStripeKeyPermissions(KEY)],
  ])('allows twenty runs of the %s in ten minutes per administrator', async (_, action) => {
    for (let i = 0; i < 20; i++) expect((await action()).success).toBe(true);
    expect(await action()).toMatchObject({ success: false, errorCode: 'RATE_LIMITED' });
    expect(limited.calls.at(-1)).toEqual([expect.any(String), 20, 10, adminId.value]);
  });
});

describe('Stripe settings', () => {
  it('records the administrator of the session as the last editor', async () => {
    const input = { config_mode: 'automatic', last_modified_by: 'somebody-else' } as never;
    expect((await updatePaymentMethodConfig(input)).success).toBe(true);
    expect((await resetToRecommendedConfig()).success).toBe(true);
    expect(h.written.map(w => w.last_modified_by)).toEqual([adminId.value, adminId.value]);
  });

  it('stops using a deleted key at once', async () => {
    expect((await getStripeServer() as unknown as { key: string }).key).toBe('sk_test_old');
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_env');
    expect(await deleteStripeConfig(crypto.randomUUID())).toEqual({ success: true });
    expect((await getStripeServer() as unknown as { key: string }).key).toBe('sk_test_env');
  });

  it('refuses to delete by anything but a configuration id', async () => {
    expect(await deleteStripeConfig('anything')).toMatchObject({ success: false, errorCode: 'INVALID_INPUT' });
    expect(h.deleted).toEqual([]);
  });

  it('lists keys without their encrypted secrets', async () => {
    const result = await listStripeConfigs();
    expect(result.data).toEqual([expect.objectContaining({ key_last_4: '1234' })]);
    expect(JSON.stringify(result.data)).not.toContain('SECRET');
    expect(h.selected.join()).not.toMatch(/encrypt|secret|_iv|_tag|\*/);
  });
});
