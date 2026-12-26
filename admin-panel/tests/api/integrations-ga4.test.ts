/** GA4 Measurement ID (GTM Server-Side purchases, #141) through API v1 and the database constraint. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_SCOPES } from '@/lib/api';
import { API_URL } from './setup';

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

let userId = '';
let adminId = '';
let keyId = '';
let key = '';
let saved: Record<string, unknown>;

const live = (method: string, body?: unknown) =>
  fetch(`${API_URL}/api/v1/integrations`, {
    method, headers: { 'X-API-Key': key, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeAll(async () => {
  const user = await db.auth.admin.createUser({ email: `integrations-ga4-${randomUUID()}@example.com`, password: randomUUID(), email_confirm: true });
  expect(user.error).toBeNull();
  userId = user.data.user!.id;
  adminId = (await db.from('admin_users').insert({ user_id: userId }).select('id').single()).data!.id;
  key = `sf_test_${randomBytes(32).toString('hex')}`;
  const row = await db.from('api_keys').insert({
    name: `integrations-ga4-${randomUUID()}`, key_prefix: key.slice(0, 12), key_hash: createHash('sha256').update(key).digest('hex'),
    admin_user_id: adminId, scopes: [...ALL_SCOPES], rate_limit_per_minute: 1000,
  }).select('id').single();
  expect(row.error).toBeNull();
  keyId = row.data!.id;
  saved = (await db.from('integrations_config').select('*').eq('id', 1).single()).data!;
});

afterAll(async () => {
  if (saved) await db.from('integrations_config').update(saved).eq('id', 1);
  await db.from('api_keys').delete().eq('id', keyId);
  await db.from('audit_log').delete().eq('user_id', userId);
  await db.from('admin_users').delete().eq('id', adminId);
  await db.auth.admin.deleteUser(userId);
});

describe('integrations API: ga4_measurement_id', () => {
  it('saves the id with GTM Server-Side and reads it back', async () => {
    const response = await live('PATCH', { gtm_server_container_url: 'https://gtm.example.com', gtm_ss_enabled: true, ga4_measurement_id: 'G-ABC123XYZ9' });
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(body.data.changed_fields).toContain('ga4_measurement_id');
    const { data } = await (await live('GET')).json();
    expect(data.ga4_measurement_id).toBe('G-ABC123XYZ9');
    expect((await db.from('integrations_config').select('ga4_measurement_id').eq('id', 1).single()).data?.ga4_measurement_id).toBe('G-ABC123XYZ9');
  });

  it('rejects a malformed id and keeps the stored one', async () => {
    const response = await live('PATCH', { ga4_measurement_id: 'GTM-ABC123' });
    expect(response.status).toBe(400);
    expect((await db.from('integrations_config').select('ga4_measurement_id').eq('id', 1).single()).data?.ga4_measurement_id).toBe('G-ABC123XYZ9');
  });

  it('refuses a malformed id at the database too', async () => {
    const { error } = await db.from('integrations_config').update({ ga4_measurement_id: 'not-an-id' }).eq('id', 1);
    expect(error).not.toBeNull();
  });

  it('clears the id with null', async () => {
    const response = await live('PATCH', { ga4_measurement_id: null });
    expect(response.status).toBe(200);
    expect((await db.from('integrations_config').select('ga4_measurement_id').eq('id', 1).single()).data?.ga4_measurement_id).toBeNull();
  });
});
