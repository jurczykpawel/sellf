/**
 * DB TEST (W432): a new Stripe key replaces the mode's configuration in one RPC
 * (replace_stripe_configuration). The webhook (endpoint id + encrypted signing secret) stays when the
 * new key belongs to the same Stripe account, so webhooks keep passing signature verification; another
 * account starts without it. A refused audit entry leaves the old configuration active. The webhook
 * secret is read for the running mode, not from the newest active row of any mode.
 *
 * REQUIRES: the local Supabase stack and APP_ENCRYPTION_KEY (.env.local).
 * stripe_configurations is global state: every row is restored after each test.
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W432)
 */
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { encryptSecret } from '@/lib/services/secret-encryption';
import { getDecryptedStripeKeyInternal, getDecryptedWebhookSecretInternal, getStripeConfigReadability } from '@/lib/stripe/internal-config';
import { invalidateStripeCache, verifyWebhookSignature } from '@/lib/stripe/server';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const db = createClient(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '');
const anon = createClient(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_ANON_KEY ?? '');
const stamp = Date.now();
const webhookSecret = `whsec_w432_${stamp}`;
let actor = '';
let saved: Record<string, unknown>[] = [];

const keyParams = async (key: string, account: string | null, seenEndpoint: string | null = null, performedBy = actor) => {
  const enc = await encryptSecret(key);
  return {
    p_mode: 'test', p_encrypted_key: enc.encryptedKey, p_encryption_iv: enc.iv, p_encryption_tag: enc.tag,
    p_key_last_4: key.slice(-4), p_key_prefix: key.slice(0, 8), p_permissions_verified: true,
    p_permissions_registry_version: 'w432', p_performed_by: performedBy, p_webhook_secret_readable: true, p_account_id: account ?? undefined, p_seen_endpoint_id: seenEndpoint ?? undefined,
  };
};

/** Active configuration of a mode with a registered webhook, as createStripeWebhookEndpoint leaves it. */
const seedActive = async (mode: 'test' | 'live', account: string | null, withWebhook = true) => {
  const key = await encryptSecret(`rk_${mode}_old${stamp}`);
  const secret = await encryptSecret(webhookSecret);
  const { data, error } = await db.from('stripe_configurations').insert({
    mode, encrypted_key: key.encryptedKey, encryption_iv: key.iv, encryption_tag: key.tag, key_last_4: 'old1',
    key_prefix: `rk_${mode}_`, account_id: account, is_active: true,
    ...(withWebhook ? { webhook_endpoint_id: `we_w432_${mode}`, webhook_signing_secret_enc: secret.encryptedKey,
      webhook_signing_iv: secret.iv, webhook_signing_tag: secret.tag } : {}),
  }).select('*').single();
  if (error) throw error;
  return data;
};

const active = async (mode = 'test') =>
  (await db.from('stripe_configurations').select('*').eq('mode', mode).eq('is_active', true).maybeSingle()).data;

const signed = (secret: string) => {
  const payload = JSON.stringify({ id: `evt_w432_${stamp}`, object: 'event', type: 'checkout.session.completed', data: { object: {} } });
  return { payload, header: Stripe.webhooks.generateTestHeaderString({ payload, secret }) };
};

beforeAll(async () => {
  const admin = await db.auth.admin.createUser({ email: `w432-admin-${stamp}@example.com`, email_confirm: true });
  if (admin.error) throw admin.error;
  actor = admin.data.user!.id;
});

beforeEach(async () => {
  saved = (await db.from('stripe_configurations').select('*')).data ?? [];
  await db.from('stripe_configurations').delete().not('id', 'is', null);
  vi.stubEnv('STRIPE_SECRET_KEY', '');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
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
  await db.from('audit_log').delete().eq('performed_by', actor);
  await db.auth.admin.deleteUser(actor);
});

describe('replace_stripe_configuration', () => {
  it('a new key of the same Stripe account keeps the webhook, and a webhook still passes signature verification', async () => {
    const old = await seedActive('test', 'acct_w432_same');
    const result = await db.rpc('replace_stripe_configuration', await keyParams(`rk_test_new${stamp}abcd`, 'acct_w432_same'));
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ mode: 'test', webhook: 'kept' });

    const now = await active();
    expect(now).toMatchObject({
      id: (result.data as { id: string }).id, key_last_4: 'abcd', account_id: 'acct_w432_same', rotation_reminder_sent: false,
      webhook_endpoint_id: old.webhook_endpoint_id, webhook_signing_secret_enc: old.webhook_signing_secret_enc,
      webhook_signing_iv: old.webhook_signing_iv, webhook_signing_tag: old.webhook_signing_tag,
    });
    expect((await db.from('stripe_configurations').select('is_active').eq('id', old.id).single()).data!.is_active).toBe(false);

    const { payload, header } = signed(webhookSecret);
    await expect(verifyWebhookSignature(payload, header)).resolves.toMatchObject({ id: `evt_w432_${stamp}` });

    const audit = (await db.from('audit_log').select('operation, old_values, new_values')
      .eq('performed_by', actor).eq('table_name', 'stripe_configurations')).data!;
    expect(audit).toEqual([{ operation: 'INSERT', old_values: { id: old.id, account_id: 'acct_w432_same', key_last_4: 'old1' },
      new_values: { action: 'stripe_key_replaced', id: now!.id, mode: 'test', account_id: 'acct_w432_same', key_last_4: 'abcd', webhook: 'kept' } }]);
  });

  it('a key of another Stripe account starts without the old webhook and says it must be set up', async () => {
    await seedActive('test', 'acct_w432_old');
    const result = await db.rpc('replace_stripe_configuration', await keyParams(`rk_test_new${stamp}efgh`, 'acct_w432_other'));
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ webhook: 'setup_required' });
    expect(await active()).toMatchObject({ account_id: 'acct_w432_other', webhook_endpoint_id: null,
      webhook_signing_secret_enc: null, webhook_signing_iv: null, webhook_signing_tag: null });
    expect(await getDecryptedWebhookSecretInternal('test')).toBeNull();
  });

  it('an old row of unknown account keeps its webhook only when the new key sees that endpoint', async () => {
    await seedActive('test', null);
    const seen = await db.rpc('replace_stripe_configuration', await keyParams(`rk_test_new${stamp}ijkl`, 'acct_w432_x', 'we_w432_test'));
    expect(seen.data).toMatchObject({ webhook: 'kept' });
    expect((await active())!.webhook_endpoint_id).toBe('we_w432_test');

    const unseen = await db.rpc('replace_stripe_configuration', await keyParams(`rk_test_new${stamp}mnop`, 'acct_w432_y', 'we_other'));
    expect(unseen.data).toMatchObject({ webhook: 'setup_required' });
  });

  it('the first key of a mode has no webhook to keep', async () => {
    const result = await db.rpc('replace_stripe_configuration', await keyParams(`rk_test_new${stamp}qrst`, 'acct_w432_first'));
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ webhook: 'none' });
  });

  it('a refused audit entry leaves the old configuration active and adds no row', async () => {
    const old = await seedActive('test', 'acct_w432_same');
    const refused = await db.rpc('replace_stripe_configuration',
      await keyParams(`rk_test_new${stamp}uvwx`, 'acct_w432_same', null, crypto.randomUUID()));
    expect(refused.error?.code).toBe('23503');
    expect((await active())!.id).toBe(old.id);
    expect((await db.from('stripe_configurations').select('id')).data).toHaveLength(1);
  });

  it('anon and authenticated cannot call it', async () => {
    const refused = await anon.rpc('replace_stripe_configuration', await keyParams(`rk_test_new${stamp}yzab`, 'acct_w432_same'));
    expect(refused.error).not.toBeNull();
    expect(await active()).toBeNull();
  });
});

describe('webhook secret of the running mode', () => {
  it('a newer active row of the other mode without a webhook does not hide the running mode\'s secret', async () => {
    await seedActive('test', 'acct_w432_test', true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await seedActive('live', 'acct_w432_live', false);

    expect(await getDecryptedWebhookSecretInternal('test')).toBe(webhookSecret);
    expect(await getDecryptedWebhookSecretInternal('live')).toBeNull();
    const { payload, header } = signed(webhookSecret);
    await expect(verifyWebhookSignature(payload, header)).resolves.toMatchObject({ id: `evt_w432_${stamp}` });
  });
});

/** SQL as the migration runs it (postgres), in one transaction. */
const psql = (sql: string) => execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres',
  '-v', 'ON_ERROR_STOP=1', '-At', '-1'], { input: sql, encoding: 'utf8', timeout: 20000 });
const lit = (value: string | null) => (value === null ? 'NULL' : `'${value.replace(/'/g, "''")}'`);
/** The W432b data fix of the release file: every row's mode becomes its key's mode, then the CHECK holds it. */
const modeFixSql = () => {
  const file = readFileSync(resolve(__dirname, '../../../../supabase/migrations/20261214120000_release_2026_12_2.sql'), 'utf8');
  const fix = /-- W432b mode follows the key \(begin\)\n([\s\S]*?)-- W432b mode follows the key \(end\)/.exec(file);
  if (!fix) throw new Error('W432b mode fix block not found in the release migration');
  return fix[1];
};
/** A row as 12.1 left it: the CHECK of 12.2 is lifted for the insert, then the fix block runs. */
const upgradeWithRow = async (row: { mode: string; key_prefix: string; sentinel: boolean; active?: boolean; secret?: string; key_last_4?: string }) => {
  const key = await encryptSecret(`${row.key_prefix}w432b${stamp}`);
  const secret = row.secret ? await encryptSecret(row.secret) : null;
  const enc = row.sentinel ? { encryptedKey: 'env_config_sentinel', iv: 'env_config_sentinel', tag: 'env_config_sentinel' } : key;
  psql(`ALTER TABLE public.stripe_configurations DROP CONSTRAINT IF EXISTS stripe_configurations_mode_matches_key;
INSERT INTO public.stripe_configurations(mode, encrypted_key, encryption_iv, encryption_tag, key_last_4, key_prefix, is_active,
  webhook_endpoint_id, webhook_signing_secret_enc, webhook_signing_iv, webhook_signing_tag)
VALUES (${lit(row.mode)}, ${lit(enc.encryptedKey)}, ${lit(enc.iv)}, ${lit(enc.tag)}, ${lit(row.key_last_4 ?? 'w432')}, ${lit(row.key_prefix)}, ${row.active ?? true},
  ${secret ? lit(`we_w432b_${stamp}`) : 'NULL'}, ${lit(secret?.encryptedKey ?? null)}, ${lit(secret?.iv ?? null)}, ${lit(secret?.tag ?? null)});
${modeFixSql()}`);
};

describe('W432b: a configuration row has the mode of its key', () => {
  it('V2: the 12.1 sentinel of an sk_test_ env key on a production build (mode=live) verifies webhooks after the upgrade', async () => {
    // A sentinel row names the env key it was saved with.
    await upgradeWithRow({ mode: 'live', key_prefix: 'sk_test_', key_last_4: `sk_test_w432b_env_key_${stamp}`.slice(-4), sentinel: true, secret: webhookSecret });
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('STRIPE_SECRET_KEY', `sk_test_w432b_env_key_${stamp}`);
    invalidateStripeCache();

    expect((await db.from('stripe_configurations').select('mode, is_active')).data).toEqual([{ mode: 'test', is_active: true }]);
    const { payload, header } = signed(webhookSecret);
    await expect(verifyWebhookSignature(payload, header)).resolves.toMatchObject({ id: `evt_w432_${stamp}` });
  });

  it('a stale sentinel whose key mode already has an active configuration is deactivated, the configuration stays', async () => {
    const kept = await seedActive('test', 'acct_w432b_db');
    await upgradeWithRow({ mode: 'live', key_prefix: 'sk_test_', sentinel: true, secret: webhookSecret });

    expect(await active('test')).toMatchObject({ id: kept.id });
    expect(await active('live')).toBeNull();
    expect((await db.from('stripe_configurations').select('mode').eq('is_active', false)).data).toEqual([{ mode: 'test' }]);
  });

  it('the database refuses a row whose mode differs from its key', async () => {
    const refused = await db.from('stripe_configurations').insert({ mode: 'live', encrypted_key: 'x', encryption_iv: 'x',
      encryption_tag: 'x', key_last_4: 'w432', key_prefix: 'sk_test_', is_active: true });
    expect(refused.error?.code).toBe('23514');
    const rpc = await db.rpc('replace_stripe_configuration', { ...(await keyParams(`rk_test_new${stamp}w432`, 'acct_w432b')), p_mode: 'live' });
    expect(rpc.error?.code).toBe('23514');
    expect(await active('live')).toBeNull();
  });
});

describe('W432b: a configuration that cannot be decrypted', () => {
  /** encryption_iv of 14 bytes, as measured on a production row ("Invalid IV length"). */
  const shortIv = Buffer.alloc(14, 7).toString('base64');

  it('is reported (code in the log, readability flags), not silently replaced by the env key', async () => {
    const row = await seedActive('test', 'acct_w432b_iv');
    await db.from('stripe_configurations').update({ encryption_iv: shortIv, webhook_signing_iv: shortIv }).eq('id', row.id);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await getDecryptedStripeKeyInternal('test')).toBeNull();
    expect(logged.mock.calls.map((call) => String(call[0])).join('\n')).toContain('STRIPE_DB_KEY_UNREADABLE');
    expect(await getStripeConfigReadability('test')).toEqual({ configured: true, keyReadable: false, webhookSecretReadable: false });
    logged.mockRestore();
  });

  it('a new key of the same account does not carry a webhook secret nobody can decrypt', async () => {
    await seedActive('test', 'acct_w432b_iv');
    const result = await db.rpc('replace_stripe_configuration',
      { ...(await keyParams(`rk_test_new${stamp}ivxx`, 'acct_w432b_iv')), p_webhook_secret_readable: false });
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ webhook: 'setup_required' });
    expect(await active()).toMatchObject({ webhook_endpoint_id: null, webhook_signing_secret_enc: null });
  });
});

describe('W432b: two saves at the same time', () => {
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
  /** Session A holds its replacement open for 2 s; B saves meanwhile and must get a readable answer. */
  const raceWith = async (key: string) => {
    const params = await keyParams(`rk_test_a${stamp}${key}`, 'acct_w432b_race');
    const call = `select public.replace_stripe_configuration(p_mode => 'test', p_encrypted_key => ${lit(params.p_encrypted_key)},
      p_encryption_iv => ${lit(params.p_encryption_iv)}, p_encryption_tag => ${lit(params.p_encryption_tag)}, p_key_last_4 => 'aaaa',
      p_key_prefix => 'rk_test_', p_permissions_verified => true, p_permissions_registry_version => 'w432b',
      p_performed_by => ${lit(actor)}, p_webhook_secret_readable => true, p_account_id => 'acct_w432b_race');`;
    const holder = promisify(execFile)('docker', ['exec', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1',
      '-c', `begin; set local role service_role; set local request.jwt.claims = '{"role":"service_role"}'; ${call} select pg_sleep(2); commit;`]);
    await pause(700);
    const second = await db.rpc('replace_stripe_configuration', await keyParams(`rk_test_b${stamp}${key}`, 'acct_w432b_race'));
    await holder;
    return second;
  };

  it('replacing an existing key: the second save is told to retry, one active row remains', async () => {
    await seedActive('test', 'acct_w432b_race');
    const second = await raceWith('ex01');
    expect(second.error).toBeNull();
    expect(second.data).toEqual({ error: 'concurrent_save' });
    expect((await db.from('stripe_configurations').select('key_last_4').eq('is_active', true)).data).toEqual([{ key_last_4: 'aaaa' }]);
  });

  it('the first key of a mode: the second save is told to retry', async () => {
    const second = await raceWith('fr01');
    expect(second.data).toEqual({ error: 'concurrent_save' });
    expect((await db.from('stripe_configurations').select('key_last_4').eq('is_active', true)).data).toEqual([{ key_last_4: 'aaaa' }]);
  });
});
