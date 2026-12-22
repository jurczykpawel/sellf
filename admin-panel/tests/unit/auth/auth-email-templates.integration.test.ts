/**
 * DB TEST: confirming the Auth mail templates stores the version with an audit entry in one transaction,
 * keeps the other shop settings, and only the service role may call it.
 * REQUIRES: the local Supabase stack (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY).
 * @see src/lib/auth/auth-email-templates.ts
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { AUTH_EMAIL_TEMPLATES_VERSION, confirmAuthEmailTemplates, readConfirmedAuthEmailTemplatesVersion, type TemplatesClient } from '@/lib/auth/auth-email-templates';

const admin = createClient(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '');
const anon = createClient(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_ANON_KEY ?? '');
const client = admin as unknown as TemplatesClient;

async function customSettings(): Promise<Record<string, unknown>> {
  const { data, error } = await admin.from('shop_config').select('custom_settings').single();
  if (error) throw error;
  return data.custom_settings as Record<string, unknown>;
}
async function setCustomSettings(value: Record<string, unknown>): Promise<void> {
  const { data } = await admin.from('shop_config').select('id').maybeSingle();
  const { error } = data
    ? await admin.from('shop_config').update({ custom_settings: value }).eq('id', data.id)
    : await admin.from('shop_config').insert({ custom_settings: value });
  if (error) throw error;
}

describe('Auth mail templates confirmation + audit entry in one transaction', () => {
  const email = `auth-templates-${randomUUID()}@example.com`;
  let adminUserId = '';
  let original: Record<string, unknown> = {};

  beforeAll(async () => {
    const { data, error } = await admin.auth.admin.createUser({ email, password: 'password123', email_confirm: true });
    if (error || !data.user) throw error ?? new Error('user missing');
    adminUserId = data.user.id;
    const { data: row } = await admin.from('shop_config').select('custom_settings').maybeSingle();
    original = (row?.custom_settings ?? {}) as Record<string, unknown>;
  });
  beforeEach(async () => {
    const rest = { ...original }; delete rest.auth_email_templates_version;
    await setCustomSettings({ ...rest, unrelated_setting: 'kept' });
  });
  // Other suites read the same shop row: give it back after every test, not only at the end.
  afterEach(async () => {
    await setCustomSettings(original);
  });
  afterAll(async () => {
    await admin.from('audit_log').delete().eq('performed_by', adminUserId);
    await admin.auth.admin.deleteUser(adminUserId);
  });

  it('saves the version with an audit entry naming the admin and keeps the other settings', async () => {
    expect(await readConfirmedAuthEmailTemplatesVersion(client)).toBeUndefined();
    expect(await confirmAuthEmailTemplates(client, { performedBy: adminUserId, details: { auth: 'session' } })).toEqual({ ok: true });
    expect(await readConfirmedAuthEmailTemplatesVersion(client)).toBe(AUTH_EMAIL_TEMPLATES_VERSION);
    expect((await customSettings()).unrelated_setting).toBe('kept');
    const { data: entries } = await admin.from('audit_log').select('table_name, operation, old_values, new_values').eq('performed_by', adminUserId);
    expect(entries).toEqual([{ table_name: 'shop_config', operation: 'UPDATE',
      old_values: { auth_email_templates_version: null }, new_values: { auth_email_templates_version: AUTH_EMAIL_TEMPLATES_VERSION, auth: 'session' } }]);
  });

  it('a refused audit entry leaves the notice in place', async () => {
    const saved = await confirmAuthEmailTemplates(client, { performedBy: randomUUID() });
    expect(saved.ok).toBe(false);
    expect(await readConfirmedAuthEmailTemplatesVersion(client)).toBeUndefined();
  });

  it('refuses callers other than the service role', async () => {
    const { error } = await anon.rpc('confirm_auth_email_templates', { p_version: AUTH_EMAIL_TEMPLATES_VERSION, p_performed_by: adminUserId, p_details: {} });
    expect(error).not.toBeNull();
    expect(await readConfirmedAuthEmailTemplatesVersion(client)).toBeUndefined();
  });
});
