/**
 * Integration settings and license key tests on the real database. Import this file first.
 * The settings row is shared by the whole shop, so every test leaves it as it found it.
 */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { db, makeAdmin, session } from '../api-key-scopes/shop';

export * from '../api-key-scopes/shop';

const hoisted = vi.hoisted(() => ({ licensed: true }));
export const license = hoisted;
vi.mock('@/lib/license/resolve', async original => ({ ...await original<typeof import('@/lib/license/resolve')>(), checkFeature: async () => hoisted.licensed }));

/** A real administrator who is signed in: panel actions get this session. */
export async function signedInAdmin() {
  const admin = await makeAdmin();
  const password = randomUUID();
  await (await db()).auth.admin.updateUserById(admin.userId, { password });
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const login = await client.auth.signInWithPassword({ email: admin.email, password });
  if (login.error) throw login.error;
  session.client = client;
  return { ...admin, client };
}

export async function settingsRow() {
  const { data, error } = await (await db()).from('integrations_config').select('*').eq('id', 1).maybeSingle();
  if (error) throw error;
  return data;
}

/** Restores the shared settings row after every test. */
export function keepSettings() {
  let saved: Awaited<ReturnType<typeof settingsRow>>;
  beforeAll(async () => {
    if (!await settingsRow()) await (await db()).from('integrations_config').insert({ id: 1 });
  });
  beforeEach(async () => { saved = await settingsRow(); });
  const restore = async () => { if (saved) await (await db()).from('integrations_config').update(saved).eq('id', 1); };
  afterEach(restore);
  afterAll(restore);
}
