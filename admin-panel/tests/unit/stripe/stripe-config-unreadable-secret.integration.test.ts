/**
 * DB TEST (W432c): the actions pass what getStripeConfigReadability measured on the stored row.
 * - saveStripeConfig gives replace_stripe_configuration p_webhook_secret_readable=false when the active
 *   row's signing secret cannot be decrypted (IV of 14 bytes), so the answer is `setup_required` and the
 *   old secret is not carried over.
 * - getStripeKeySource reports dbUnreadable=true for a row whose key cannot be decrypted.
 *
 * REQUIRES: the local Supabase stack and APP_ENCRYPTION_KEY (.env.local).
 * stripe_configurations is global state: every row is restored after each test.
 * @see src/lib/actions/stripe-config.ts (saveStripeConfig, getStripeKeySource)
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ actor: '' }));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: state.actor } }, error: null }) } })),
}));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: vi.fn(async () => undefined) }));
vi.mock('@/lib/actions/admin-auth', () => ({
  withAdminAuth: async (fn: (ctx: { user: { id: string } }) => unknown) => fn({ user: { id: state.actor } }),
}));
// Stripe answers every call as a key with all permissions; the account is the one of the stored row.
vi.mock('stripe', async () => {
  const actual = await vi.importActual<typeof import('stripe')>('stripe');
  const resource = (): unknown => new Proxy(() => undefined, {
    get: () => resource(),
    apply: async () => ({ id: 'acct_w432c', email: 'w432c@example.com', data: [] }),
  });
  class FakeStripe {
    static errors = actual.default.errors;
    constructor() { return new Proxy({}, { get: () => resource() }); }
  }
  return { ...actual, default: FakeStripe };
});

import { getStripeKeySource, saveStripeConfig } from '@/lib/actions/stripe-config';
import { encryptSecret } from '@/lib/services/secret-encryption';
import { invalidateStripeCache } from '@/lib/stripe/server';

const db = createClient(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '');
const stamp = Date.now();
/** encryption_iv of 14 bytes, as measured on a production row ("Invalid IV length"). */
const shortIv = Buffer.alloc(14, 7).toString('base64');
let saved: Record<string, unknown>[] = [];

const seedActive = async (over: Record<string, unknown>) => {
  const key = await encryptSecret(`sk_test_old${stamp}`);
  const secret = await encryptSecret(`whsec_w432c_${stamp}`);
  const { data, error } = await db.from('stripe_configurations').insert({
    mode: 'test', encrypted_key: key.encryptedKey, encryption_iv: key.iv, encryption_tag: key.tag, key_last_4: 'old1',
    key_prefix: 'sk_test_', account_id: 'acct_w432c', is_active: true, webhook_endpoint_id: 'we_w432c',
    webhook_signing_secret_enc: secret.encryptedKey, webhook_signing_iv: secret.iv, webhook_signing_tag: secret.tag, ...over,
  }).select('*').single();
  if (error) throw error;
  return data;
};

beforeAll(async () => {
  const admin = await db.auth.admin.createUser({ email: `w432c-admin-${stamp}@example.com`, email_confirm: true });
  if (admin.error) throw admin.error;
  state.actor = admin.data.user!.id;
});

beforeEach(async () => {
  saved = (await db.from('stripe_configurations').select('*')).data ?? [];
  await db.from('stripe_configurations').delete().not('id', 'is', null);
  vi.stubEnv('STRIPE_SECRET_KEY', '');
  vi.stubEnv('NODE_ENV', 'test');
  invalidateStripeCache();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  invalidateStripeCache();
  await db.from('stripe_configurations').delete().not('id', 'is', null);
  if (saved.length) {
    const restored = await db.from('stripe_configurations').insert(saved);
    if (restored.error) throw restored.error;
  }
});

afterAll(async () => {
  await db.from('audit_log').delete().eq('performed_by', state.actor);
  await db.auth.admin.deleteUser(state.actor);
});

describe('W432c: actions report what the stored row measured', () => {
  it('saveStripeConfig does not carry a webhook secret nobody can decrypt: setup_required, secret gone', async () => {
    await seedActive({ webhook_signing_iv: shortIv });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const result = await saveStripeConfig({ mode: 'test', apiKey: `sk_test_${'n'.repeat(30)}${stamp}` });

    expect(result).toMatchObject({ success: true, data: { webhook: 'setup_required' } });
    const rows = (await db.from('stripe_configurations').select('webhook_endpoint_id, webhook_signing_secret_enc').eq('is_active', true)).data;
    expect(rows).toEqual([{ webhook_endpoint_id: null, webhook_signing_secret_enc: null }]);
  });

  it('saveStripeConfig keeps a readable webhook secret of the same account (control)', async () => {
    await seedActive({});

    const result = await saveStripeConfig({ mode: 'test', apiKey: `sk_test_${'m'.repeat(30)}${stamp}` });

    expect(result).toMatchObject({ success: true, data: { webhook: 'kept' } });
  });

  it('getStripeKeySource reports a stored key that cannot be decrypted as dbUnreadable', async () => {
    await seedActive({ encryption_iv: shortIv });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await getStripeKeySource()).toMatchObject({ dbConfigured: false, dbUnreadable: true });
  });

  it('getStripeKeySource: a readable key is not dbUnreadable (control)', async () => {
    await seedActive({});

    expect(await getStripeKeySource()).toMatchObject({ activeSource: 'db', dbConfigured: true, dbUnreadable: false });
  });
});
