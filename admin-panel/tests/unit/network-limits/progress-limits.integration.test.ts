/**
 * Video and tutorial progress: rows a signed-in user can create are bounded and written only through the
 * shop's own paths. Real local database; the session of the server action is the test user's.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }));

import { markTutorialSeen } from '@/lib/actions/tutorial-progress';

const url = process.env.SUPABASE_URL!;
const OPTIONS = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, OPTIONS);
const run = crypto.randomUUID().slice(0, 8);
const sql = (statement: string) => execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
  { input: statement, encoding: 'utf8' }).trim();
let user: { id: string; client: SupabaseClient }, productId = '';

beforeAll(async () => {
  const email = `nl-progress-${run}@example.com`, password = 'nl-Progress-123!';
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw error ?? new Error('createUser failed');
  const client = createClient(url, process.env.SUPABASE_ANON_KEY!, OPTIONS);
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  user = { id: data.user.id, client };
  session.client = client;
  const product = await admin.from('products').insert({ name: `NL ${run}`, slug: `nl-progress-${run}`, price: 10, currency: 'USD', is_active: true }).select('id').single();
  if (product.error) throw product.error;
  productId = product.data.id;
  await admin.from('user_product_access').insert({ user_id: user.id, product_id: productId });
});
afterAll(async () => {
  await admin.from('video_progress').delete().eq('product_id', productId);
  await admin.from('user_product_access').delete().eq('product_id', productId);
  await admin.from('products').delete().eq('id', productId);
  await admin.auth.admin.deleteUser(user.id);
});

const record = (video: string, position = 1) => user.client.rpc('update_video_progress', { product_id_param: productId, video_id_param: video, position_param: position });
/** `calls` progress saves of the user inside one counting minute; returns how many were accepted. */
const burst = (calls: number) => Number(sql(`
  BEGIN;
  DELETE FROM public.rate_limits WHERE user_id = '${user.id}';
  SELECT set_config('request.jwt.claims', '{"sub":"${user.id}","role":"authenticated"}', true) \\g /dev/null
  CREATE TEMP TABLE accepted(n int) ON COMMIT DROP;
  DO $$ DECLARE ok int := 0; BEGIN
    FOR i IN 1..${calls} LOOP
      BEGIN PERFORM public.update_video_progress('${productId}', 'burst', i); ok := ok + 1; EXCEPTION WHEN raise_exception THEN NULL; END;
    END LOOP;
    INSERT INTO accepted VALUES (ok);
  END $$;
  SELECT n FROM accepted;
  ROLLBACK;`));

describe('video progress', () => {
  it('saves every lesson of a 300 lesson course', async () => {
    for (let i = 0; i < 300; i++) expect((await record(`lesson-${i}`)).error).toBeNull();
  }, 60_000);

  it('accepts 600 saves a minute from one user', () => {
    expect(burst(650)).toBe(600);
  });

  it('keeps at most 1000 videos per user and product, and keeps updating them', async () => {
    const filled = await admin.from('video_progress').insert(Array.from({ length: 700 }, (_, i) => ({ user_id: user.id, product_id: productId, video_id: `filler-${i}` })));
    expect(filled.error).toBeNull();
    sql(`DELETE FROM public.rate_limits WHERE user_id = '${user.id}'`);
    expect((await record('the-1001st')).error).not.toBeNull();
    expect((await record('lesson-0', 77)).data?.last_position).toBe(77);
  });

  it('cannot be written around the function', async () => {
    const insert = await user.client.from('video_progress').insert({ user_id: user.id, product_id: productId, video_id: 'direct' });
    const update = await user.client.from('video_progress').update({ view_count: 99 }).eq('user_id', user.id);
    expect(insert.error?.code).toBe('42501');
    expect(update.error?.code).toBe('42501');
  });
});

describe('tutorial progress', () => {
  it('cannot be written directly by a signed-in user', async () => {
    const { error } = await user.client.from('tutorial_progress').insert({ user_id: user.id, tutorial_id: 'invented-one' });
    expect(error?.code).toBe('42501');
  });

  it('is remembered when a tutorial is closed, also twice', async () => {
    expect(await markTutorialSeen('events')).toEqual({ success: true });
    expect(await markTutorialSeen('events')).toEqual({ success: true });
    const { data } = await user.client.from('tutorial_progress').select('tutorial_id');
    expect(data).toEqual([{ tutorial_id: 'events' }]);
  });
});
