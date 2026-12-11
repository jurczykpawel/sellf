/** Saving the affiliate program settings through the same RPC the admin action uses. */
import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
async function checked<T>(r: { data: T; error: unknown }): Promise<NonNullable<T>> {
  if (r.error) throw r.error; return r.data!;
}
const versions = async () => (await checked(await db.from('affiliate_program_versions').select('version'))).length;
const audits = async () => (await checked(await db.from('audit_log').select('id').eq('table_name', 'affiliate_programs'))).length;

it('creates a program version only when a setting changed', async () => {
  const actor = (await checked(await db.from('admin_users').select('user_id').order('user_id').limit(1).single())).user_id;
  const program = await checked(await db.from('affiliate_programs').select('*').single());
  const save = (version: number, changes: Record<string, unknown> = {}) => db.rpc('affiliate_program_update', {
    p_actor: actor, p_expected_version: version, p_enabled: program.enabled, p_terms_version: program.terms_version,
    p_terms: program.terms, p_hold_days: program.hold_days, p_buffer_days: program.buffer_days, p_thresholds: program.thresholds, ...changes,
  }).select('version').single();
  const [beforeVersions, beforeAudits] = [await versions(), await audits()];

  for (let attempt = 0; attempt < 3; attempt++) expect((await checked(await save(program.version))).version).toBe(program.version);
  expect(await versions()).toBe(beforeVersions);
  expect(await audits()).toBe(beforeAudits);
  expect((await save(program.version - 1)).error?.code).toBe('PT409');

  expect((await checked(await save(program.version, { p_hold_days: program.hold_days + 1 }))).version).toBe(program.version + 1);
  expect(await versions()).toBe(beforeVersions + 1);
  expect((await checked(await save(program.version + 1))).version).toBe(program.version + 2);
  expect(await versions()).toBe(beforeVersions + 2);
});
