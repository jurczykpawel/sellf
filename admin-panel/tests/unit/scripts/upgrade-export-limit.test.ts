/** Export and return point outlast the API role limit. Needs a clean `sellf-kb2` at the previous release, stack. */
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { pair, returnListed } from './fixtures/database-return';

const source = readFileSync('scripts/upgrade.sh', 'utf8');
const fn = (name: string) => source.match(new RegExp(`^${name}\\(\\) \\{[\\s\\S]*?^\\}`, 'm'))![0];
const helpers = [source.split('# database-backup:start')[1].split('# database-backup:end')[0],
  fn('migration_rpc'), fn('build_migration_batch'), fn('pending_registry_state'), source.match(/^REGISTRY_IS_VALID=.*$/m)![0]].join('\n');

it('limits export and migration to 50 seconds and keeps return at 120 seconds', () => {
  const sql = (name: string) => readFileSync('../supabase/upgrade/' + name + '.sql', 'utf8');
  expect(sql('export').match(/set statement_timeout to '50s'/g)).toHaveLength(2);
  expect(sql('return')).toContain("set statement_timeout to '120s'");
});

describe.skipIf(process.env.SELLF_RETURN_TEST !== 'sellf-kb2')('copy longer than the API role limit', () => {
  const key = randomUUID().replaceAll('-', '');
  const rows = 6000;
  const alter = 'zz_alter_' + key, truncate = 'zz_truncate_' + key;
  let dir = '';
  const psql = (query: string) => execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-X', '-U', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'],
    { input: query, encoding: 'utf8' }).trim();
  const definition = () => psql(`select pg_get_functiondef(oid)||proacl::text from pg_proc where proname='apply_migration'`);
  async function limit(value: string) {
    psql(`alter role authenticator set statement_timeout='${value}'`);
    execFileSync('docker', ['restart', getTestDatabaseContainer().replace('_db_', '_rest_')]);
    for (let i = 0; i < 100; i++) {
      const ok = await fetch(`${process.env.SUPABASE_URL}/rest/v1/`, { headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY! } }).then(r => r.ok, () => false);
      if (ok) return;
      await sleep(200);
    }
    throw new Error('API did not restart');
  }
  const shell = async (script: string, sqlDir = path.resolve('../supabase/upgrade')) => (await promisify(execFile)('bash', ['-c', `set -uo pipefail
    INSTALL_DIR='${dir}' TMP_DIR='${dir}' LOG_FILE='${dir}/log' DB_SQL='${sqlDir}'
    SUPABASE_URL="$SUPABASE_URL" SERVICE_KEY="$SUPABASE_SERVICE_ROLE_KEY" DB_EXPORT_STATE="" MANUAL_RETURN=false
    log() { echo "$*"; }
    ${helpers}
    database_backup || exit 1
    ${script}`], { encoding: 'utf8', maxBuffer: 1 << 28 })).stdout;
  const copied = () => shell('[ -z "$DB_FILE" ] || gzip -dc "$DB_FILE"');

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'upgrade-limit-'));
    symlinkSync(path.resolve('../supabase'), path.join(dir, 'supabase'));
    psql(`insert into public.audit_log(table_name,operation,new_values) select 'seed_${key}','INSERT',
      jsonb_build_object('x',(select string_agg(md5(i::text||j),'') from generate_series(1,500) j)) from generate_series(1,${rows}) i`);
  }, 120_000);
  afterAll(async () => {
    await limit('8s');
    psql(`delete from public.audit_log where table_name in ('seed_${key}','late_${key}');
      delete from public.payment_transactions where customer_email='late_${key}@kb2.test'`);
    rmSync(dir, { recursive: true, force: true });
  }, 120_000);

  it('saves every row through the real API', async () => {
    await limit('1s');
    const out = await copied();
    expect(out).not.toContain('No backup file');
    expect(out.split(`seed_${key}`).length - 1).toBe(rows);
  }, 300_000);

  it('lets the shop write during the copy and keeps one consistent state', async ({ onTestFinished }) => {
    await limit('60s');
    onTestFinished(() => { psql(`drop table if exists public.${alter}, public.${truncate}`); });
    psql(`create table public.${alter} as select 11 as id; create table public.${truncate} as select 22 as id`);
    const active = () => psql(`select count(*) from pg_stat_activity
      where pid in (select pid from pg_locks where relation='public.audit_log'::regclass and granted)
      and state='active' and query like '%"sellf_export"%' and pid<>pg_backend_pid()`) !== '0';
    const copy = copied();
    for (let i = 0; i < 500 && !active(); i++) await sleep(20);

    const started = Date.now();
    psql(`insert into public.payment_transactions(customer_email,amount,currency,session_id) values ('late_${key}@kb2.test',100,'PLN','cs_${key}');
      insert into public.audit_log(table_name,operation) values ('late_${key}','INSERT')`);
    const waited = Date.now() - started;
    const stillCopying = active();
    psql(`begin; alter table public.${alter} alter column id type bigint; truncate public.${truncate}; commit`);
    const out = await copy;
    expect(waited).toBeLessThan(1000);
    expect(stillCopying).toBe(true);
    expect(out).toContain(`seed_${key}`);
    expect(out).not.toContain(`late_${key}`);
    const saved = out.split('\n').filter(line => line.includes(key) && line.includes('public__zz_')).map(line => JSON.parse(line));
    expect(saved).toEqual([[`public__${alter}`, { id: 11 }], [`public__${truncate}`, { id: 22 }]]);
  }, 300_000);

  it('starts the copy again when a table was rewritten before the locks', async () => {
    await limit('60s');
    // A pause between the snapshot and the locks, long enough to commit a rewrite in it.
    const sqlDir = path.join(dir, 'paused');
    cpSync(path.resolve('../supabase/upgrade'), sqlDir, { recursive: true });
    const copy = readFileSync(path.join(sqlDir, 'copy.sql'), 'utf8');
    writeFileSync(path.join(sqlDir, 'copy.sql'), copy.replace("execute 'lock table '", "perform pg_sleep(2); execute 'lock table '"));
    psql(`create table public.${alter} as select 11 as id`);
    const out = shell('gzip -dc "$DB_FILE"', sqlDir);
    for (let i = 0; i < 500 && psql(`select count(*) from pg_stat_activity where wait_event='PgSleep' and query like '%sellf_export%'`) === '0'; i++) await sleep(20);
    psql(`alter table public.${alter} alter column id type bigint`);
    try {
      expect(await out).toContain(`["public__${alter}", {"id":11}]`);
    } finally { psql(`drop table public.${alter}`); }
  }, 120_000);

  // Runs last: it upgrades the stack and returns it. The earlier exports stand for an interrupted update.
  it('creates the return point under the limit, restores the previous release and leaves apply_migration unchanged', async () => {
    await limit('1s');
    psql(`alter function public.apply_migration(text,text,text) reset statement_timeout`);
    const before = definition();
    const out = await shell(`APPLIED=$(migration_rpc get_migration_status '{}')
      PENDING_MIGRATIONS=(${pair.toMigration}) MIGRATION_PENDING_COUNT=1 DB_RETURN=true
      BATCH_FILE="$TMP_DIR/batch.sql" PAYLOAD_FILE="$TMP_DIR/payload.json" LAST_MIGRATION=\${PENDING_MIGRATIONS[0]}
      build_migration_batch "$BATCH_FILE" "$LAST_MIGRATION" && with_return_point && apply_with_backup || echo failed`);
    expect(out).not.toMatch(/Retrying|failed/);
    expect(definition()).toBe(before);
    const headers = { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
    await returnListed(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    const returned = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/sellf_return`, { method: 'POST', headers, body: '{"preview":false}' });
    expect(await returned.json()).toEqual({ restored: true });
    expect(psql(`select max(version) from supabase_migrations.schema_migrations`)).toBe(pair.fromVersion);
    expect(definition()).toBe(before);
  }, 300_000);
});
