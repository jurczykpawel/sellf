/**
 * "Banner from your site" through API v1. The dev server runs with E2E_MODE (every Pro feature on), so the
 * free-tier answers are taken from the same route handler called in this process with those flags cleared.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PATCH } from '@/app/api/v1/integrations/route';
import { ALL_SCOPES } from '@/lib/api';
import { API_URL } from './setup';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const anon = createClient(url, process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

const external = {
  consent_provider: 'external',
  external_consent: { adapter: 'auto', snippet: '<script src="https://consent.cookiebot.com/uc.js" data-cbid="x"></script>' },
};
let userId = '';
let adminId = '';
let keyId = '';
let key = '';
let saved: Record<string, unknown>;

const headers = () => ({ 'X-API-Key': key, 'Content-Type': 'application/json' });
const live = (method: string, body?: unknown) =>
  fetch(`${API_URL}/api/v1/integrations`, { method, headers: headers(), ...(body ? { body: JSON.stringify(body) } : {}) });

async function patchWithoutPro(body: unknown) {
  for (const name of ['E2E_MODE', 'DEMO_MODE', 'SELLF_LICENSE_KEY']) vi.stubEnv(name, '');
  try {
    return await PATCH(new NextRequest(`${API_URL}/api/v1/integrations`, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) }));
  } finally {
    vi.unstubAllEnvs();
  }
}

beforeAll(async () => {
  const user = await db.auth.admin.createUser({ email: `integrations-consent-${randomUUID()}@example.com`, password: randomUUID(), email_confirm: true });
  expect(user.error).toBeNull();
  userId = user.data.user!.id;
  const admin = await db.from('admin_users').insert({ user_id: userId }).select('id').single();
  adminId = admin.data!.id;
  key = `sf_test_${randomBytes(32).toString('hex')}`;
  const row = await db.from('api_keys').insert({
    name: `integrations-consent-${randomUUID()}`, key_prefix: key.slice(0, 12), key_hash: createHash('sha256').update(key).digest('hex'),
    admin_user_id: adminId, scopes: [...ALL_SCOPES], rate_limit_per_minute: 1000,
  }).select('id').single();
  expect(row.error).toBeNull();
  keyId = row.data!.id;
  saved = (await db.from('integrations_config').select('*').eq('id', 1).single()).data!;
  await db.from('integrations_config').update({ consent_provider: 'sellf', external_consent: null, sellf_license: null }).eq('id', 1);
});

afterAll(async () => {
  if (saved) await db.from('integrations_config').update(saved).eq('id', 1);
  await db.from('api_keys').delete().eq('id', keyId);
  await db.from('audit_log').delete().eq('user_id', userId);
  await db.from('admin_users').delete().eq('id', adminId);
  await db.auth.admin.deleteUser(userId);
});

describe('integrations API: banner from your site', () => {
  it('needs Pro to switch to the external banner', async () => {
    const response = await patchWithoutPro(external);
    expect(response.status).toBe(403);
    expect((await response.json()).error.message).toBe('Banner from your site requires a Pro license');
    expect((await db.from('integrations_config').select('consent_provider').eq('id', 1).single()).data?.consent_provider).toBe('sellf');
  });

  it('saves pasted code as scripts with Pro, names the system and audits the key', async () => {
    const response = await live('PATCH', external);
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(body.data.detected_consent_adapter).toBe('cookiebot');
    expect(body.data.changed_fields).toContain('consent_provider');
    const audit = await db.from('audit_log').select('new_values').eq('table_name', 'integrations_config').eq('user_id', userId);
    expect(audit.data).toHaveLength(1);
    expect(audit.data![0].new_values).toMatchObject({ actor_method: 'api_key', api_key_id: keyId });
  });

  it('reads the mode back with the script list and no secrets', async () => {
    const { data } = await (await live('GET')).json();
    expect(data.consent_provider).toBe('external');
    expect(data.external_consent.snippet).toEqual([{ src: 'https://consent.cookiebot.com/uc.js', attrs: { 'data-cbid': 'x', async: '' } }]);
    expect(data).not.toHaveProperty('sellf_license');
    expect(data).not.toHaveProperty('facebook_capi_token');
  });

  it('gives the storefront the mode and settings', async () => {
    const { data, error } = await anon.rpc('get_public_integrations_config');
    expect(error).toBeNull();
    expect(data.consent_provider).toBe('external');
    expect(data.external_consent.adapter).toBe('auto');
  });

  it('goes back to the Sellf banner without Pro', async () => {
    const response = await patchWithoutPro({ consent_provider: 'sellf' });
    expect(response.status).toBe(200);
  });
});
