/**
 * DB TEST: the updater applies all pending migrations in one transaction.
 * Runs the migration, swap, health and rollback steps of scripts/upgrade.sh
 * against the local Supabase stack's real apply_migration RPC.
 *
 * REQUIRES: an isolated local Supabase stack (SUPABASE_URL, service key,
 * SUPABASE_DB_CONTAINER). UPGRADE_SCRIPT_UNDER_TEST may point at another
 * upgrade.sh (e.g. a previous release) to compare behaviour.
 *
 * @see admin-panel/scripts/upgrade.sh (migration-batch block)
 * @see supabase/migrations/20260303000000_migration_rpc.sql
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { pair, returnListed } from './fixtures/database-return';
import { freePort, pm2Health, probeServer, quickSleep } from './fixtures/startup-probe';

const execute = promisify(execFile);
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const scriptPath = process.env.UPGRADE_SCRIPT_UNDER_TEST || path.resolve(__dirname, '../../../scripts/upgrade.sh');
const directories: string[] = [];
const cleanupSql: string[] = [];

function psql(sql: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], {
    input: sql, encoding: 'utf8',
  }).trim();
}

function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  if (from < 0 || to <= from) throw new Error(`Missing upgrade block: ${start}`);
  return source.slice(from, to);
}

async function registry(): Promise<string[]> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_migration_status`, {
    method: 'POST', headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' }, body: '{}',
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { version: string }[]).map(entry => entry.version);
}

/**
 * Removes exactly one fixture's records, in one transaction. The schema is dropped only when
 * our own CREATE SCHEMA succeeded: that migration stamps it with the fixture's secret `owner`
 * comment right after creating it, so a failed CREATE (someone else's schema) leaves no stamp
 * and nothing is dropped. Registry rows go only when their name carries the fixture's UUID, so a
 * version that another run happened to draw is never deleted.
 */
function fixtureCleanupSql(token: string, owner: string, versions: string[]): string {
  return `BEGIN;
DO $cleanup$ BEGIN
  IF obj_description(to_regnamespace('upgrade_test_${token}')::oid, 'pg_namespace') = '${owner}' THEN
    DROP SCHEMA upgrade_test_${token} CASCADE;
  END IF;
END $cleanup$;
DELETE FROM supabase_migrations.schema_migrations
 WHERE version IN (${versions.map(version => `'${version}'`).join(', ')}) AND name LIKE 'upgrade\\_${token}\\_%';
COMMIT;`;
}

/**
 * Three release migrations with fresh timestamps; `brokenSecond` makes the middle one fail.
 * Each fixture owns a UUID: its schema (`upgrade_test_<uuid>`, created without IF NOT EXISTS so a
 * clash fails instead of reusing someone else's) and its registry names (`upgrade_<uuid>_*`).
 * Fixture tables never live in `public`: the Security Advisor lint (SA-0013, tables without RLS)
 * scans `public` in a parallel worker and must not see them.
 */
async function releaseMigrations(brokenSecond: boolean) {
  const token = randomUUID().replaceAll('-', '');
  const owner = randomUUID();
  const base = 20990000000000 + randomInt(1, 999_999_999) * 10;
  const suffix = `upgrade_${token}`;
  const schema = `upgrade_test_${token}`;
  const tables = [`${schema}.${suffix}_first`, `${schema}.${suffix}_third`];
  const migrations = {
    [`${base + 1}_${suffix}_first`]: `CREATE SCHEMA ${schema};\nCOMMENT ON SCHEMA ${schema} IS '${owner}';\nCREATE TABLE ${tables[0]} (id integer);\nINSERT INTO ${tables[0]} VALUES (1);\n`,
    [`${base + 2}_${suffix}_second`]: brokenSecond
      ? `SELECT id FROM ${schema}.${suffix}_does_not_exist;\n`
      : `ALTER TABLE ${tables[0]} ADD COLUMN note text;`,
    [`${base + 3}_${suffix}_third`]: `-- trailing comment without a final newline\nCREATE TABLE ${tables[1]} (id integer) -- no semicolon`,
  };
  const names = Object.keys(migrations);
  // A drawn version that is already registered would be skipped by apply_migration: fail loudly.
  const taken = (await registry()).filter(version => names.some(name => version.slice(0, 14) === name.slice(0, 14)));
  if (taken.length) throw new Error(`Fixture versions already registered: ${taken.join(', ')}`);
  cleanupSql.push(fixtureCleanupSql(token, owner, names.map(name => name.slice(0, 14))));
  return { migrations, names, tables, schema };
}

interface ProxyOptions {
  returnFault?: 'before' | 'after';
  checkReturn?: () => void;
  timeoutPage?: boolean;
  dropDuringMigration?: boolean;
  /** Close the apply_migration connection unanswered once the real call returned. */
  dropAfterCommit?: boolean;
  /** Replace the real apply_migration answer once the real call returned. */
  replyAfterCommit?: { status: number; body: string };
  /** Answer registry reads made after apply_migration with this body (HTTP 200). */
  registryAfterCommit?: string;
  /** Decides before forwarding: never answer, or forward and then drop the answer. */
  intercept?: (rpc: string, body: Record<string, unknown>) => Promise<'hold' | 'drop' | { reply: string } | void>;
}

/** Forwards RPC calls to the real API, optionally replacing what the updater receives. */
async function startProxy({ dropDuringMigration, timeoutPage, returnFault, checkReturn, dropAfterCommit, replyAfterCommit, registryAfterCommit, intercept }: ProxyOptions) {
  let applied = false;
  let committed: Promise<string> | undefined;
  const proxy = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (timeoutPage && request.url?.endsWith('/sellf_export') && JSON.parse(body).tbl.startsWith('public__')) {
      response.writeHead(500);
      response.end(JSON.stringify({ code: '57014', details: 'private row contents' }));
      return;
    }
    const action = await intercept?.(request.url!.split('/').pop()!, JSON.parse(body));
    if (action === 'hold') return;
    if (typeof action === 'object') {
      response.end(action.reply);
      return;
    }
    // The faults are about the return itself, not the preview after a successful migration.
    const returning = request.url?.endsWith('/sellf_return') && JSON.parse(body).preview === false;
    if (returning) checkReturn?.();
    if (returning && returnFault === 'before') {
      request.socket.destroy();
      return;
    }
    const pending = fetch(`${SUPABASE_URL}${request.url}`, {
      method: 'POST', body,
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    });
    if (dropDuringMigration && request.url?.endsWith('/apply_migration')) {
      committed = pending.then(r => r.text());
      request.socket.destroy();
      return;
    }
    const upstream = await pending;
    const text = await upstream.text();
    if (action === 'drop') {
      request.socket.destroy();
      return;
    }
    if (returning && returnFault === 'after') {
      request.socket.destroy();
      return;
    }
    if (request.url?.endsWith('/apply_migration')) {
      applied = true;
      if (dropAfterCommit) {
        request.socket.destroy();
        return;
      }
      if (replyAfterCommit) {
        response.writeHead(replyAfterCommit.status);
        response.end(replyAfterCommit.body);
        return;
      }
    }
    if (applied && registryAfterCommit !== undefined && request.url?.endsWith('/get_migration_status')) {
      response.end(registryAfterCommit);
      return;
    }
    response.writeHead(upstream.status);
    response.end(text);
  });
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const address = proxy.address();
  if (!address || typeof address === 'string') throw new Error('Missing proxy address');
  return {
    committed: () => committed,
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>(resolve => { proxy.close(() => resolve()); proxy.closeAllConnections(); }),
  };
}

// Where the first run is killed: a copy of this source, or a log line starting with this text.
const interruptAt = {
  swap: { cp: '$EXTRACT_DIR/.next', log: '' },
  swapped: { cp: '', log: 'Files swapped' },
  migrated: { cp: '', log: 'Migrations applied' },
  rollback: { cp: '$INSTALL_DIR/.backup/.next', log: '' },
};
type InterruptAt = keyof typeof interruptAt;
type Retry = 'rejectedMigration' | 'failedTrial';

async function runUpgrade(migrations: Record<string, string>, apiUrl = SUPABASE_URL, mode: 'normal' | 'manual' | 'startupFailure' | 'delayedCommit' = 'normal',
  previous: { script: string; upgradeDir: string; from: string; to: string } | { from?: string; interrupt?: 'KILL' | 'TERM'; at?: InterruptAt; retry?: Retry } = {}) {
  const updater = 'script' in previous ? previous : { script: scriptPath, upgradeDir: '../supabase/upgrade', to: pair.to, from: previous.from ?? pair.from };
  const source = readFileSync(updater.script, 'utf8');
  const dir = mkdtempSync(path.join(tmpdir(), 'sellf-migration-tx-'));
  directories.push(dir);
  const health = createServer((_, response) => response.end('healthy'));
  await new Promise<void>(resolve => health.listen(0, '127.0.0.1', resolve));
  // A later manual return in the same test checks the restored server too.
  onTestFinished(() => new Promise<void>(resolve => health.close(() => resolve())));
  const address = health.address();
  if (!address || typeof address === 'string') throw new Error('Missing health address');
  const port = await freePort();
  const install = path.join(dir, 'install');
  const release = path.join(dir, 'release');
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(path.join(dir, 'scratch'));
  for (const [folder, code] of [[install, 'old-code'], [release, 'new-code']]) {
    mkdirSync(path.join(folder, '.next/standalone/admin-panel'), { recursive: true });
    mkdirSync(path.join(folder, 'supabase/migrations'), { recursive: true });
    writeFileSync(path.join(folder, '.next/standalone/admin-panel/server.js'), folder === release ? probeServer : code);
    writeFileSync(path.join(folder, 'version.txt'), code === 'old-code' ? '2026.11.1\n' : '2026.11.2\n');
  }
  if (mode === 'manual' || mode === 'startupFailure') {
    writeFileSync(path.join(release, 'version.txt'), `${updater.to}\n`);
    cpSync(updater.upgradeDir, path.join(release, 'supabase/upgrade'), { recursive: true });
    writeFileSync(path.join(install, 'version.txt'), `${updater.from}\n`);
  }
  for (const [name, sql] of Object.entries(migrations)) writeFileSync(path.join(release, `supabase/migrations/${name}.sql`), sql);
  writeFileSync(path.join(install, '.env.local'), `SUPABASE_URL=${apiUrl}\nSUPABASE_SERVICE_ROLE_KEY=${SERVICE_KEY}\nPORT=${port}\n`, { mode: 0o600 });
  writeFileSync(path.join(bin, 'sleep'), quickSleep + '\n[ "$1" != 70 ] || exec /bin/sleep 3\n[ "$1" != 1 ] || exec /bin/sleep 1\n', { mode: 0o755 });
  writeFileSync(path.join(dir, 'pm2-state'), 'online');
  writeFileSync(path.join(bin, 'pm2'), `#!/bin/bash
state="$FIXTURE_DIR/pm2-state"
case "$1" in
  stop|restart) [ -f "$state" ] || exit 1
    if [ "$1" = stop ]; then echo stopped > "$state"; else echo online > "$state"; fi ;;
  delete) rm -f "$state" ;;
  start) echo online > "$state"
    head -1 "$FIXTURE_DIR/install/.next/standalone/admin-panel/server.js" | sed 's|^//||' | tr -d '\\n' >> "$FIXTURE_DIR/started" ;;
  jlist) if [ -f "$state" ]; then echo '[{"name":"sellf-fixture","pm2_env":{"status":"'$(cat "$state")'"}}]'
    else echo '[]'; fi ;;
esac
`, { mode: 0o755 });
  writeFileSync(path.join(dir, 'harness.sh'), `#!/bin/bash
set -euo pipefail
${pm2Health(address.port)}
${mode === 'startupFailure' ? `curl() {
  if [[ "$*" == *"http://localhost:"* ]]; then
    [[ "$(cat "$FIXTURE_DIR/started")" == *old-code ]]
  else command curl "$@"; fi
}` : ''}
INSTALL_DIR="$FIXTURE_DIR/install"
EXTRACT_DIR="$FIXTURE_DIR/release"
TMP_DIR="$FIXTURE_DIR/scratch"
PROGRESS_FILE="$FIXTURE_DIR/progress.json"
LOG_FILE="$FIXTURE_DIR/upgrade.log"
PM2_BIN="$FIXTURE_DIR/bin/pm2"
PM2_NAME=sellf-fixture
TAG_NAME=v2026.11.2
${between(source, '# ===== HELPERS =====', '# Stage 2 is this same script')}
cp() {
  command cp "$@" || return 1
  if [ -n "\${INTERRUPT:-}" ] && [ "$2" = "${'interrupt' in previous ? interruptAt[previous.at ?? 'swap'].cp : ''}" ]; then kill -"$INTERRUPT" $$; fi
}
eval "original_$(declare -f log)"
log() {
  original_log "$@"
  local at="${'interrupt' in previous ? interruptAt[previous.at ?? 'swap'].log : ''}"
  if [ -n "\${INTERRUPT:-}" ] && [ -n "$at" ] && [[ "$1" == "$at"* ]]; then kill -"$INTERRUPT" $$; fi
}
${between(source, '# ===== STEP 4b: MIGRATION PREFLIGHT =====', '# ===== FIREWALL CHECK =====')}
`);
  const env: NodeJS.ProcessEnv = { ...process.env, FIXTURE_DIR: dir, PATH: `${bin}:${process.env.PATH}`, MIGRATION_RECHECK_SECONDS: mode === 'delayedCommit' ? '' : '0' };
  const harness = path.join(dir, 'harness.sh');
  if ('interrupt' in previous && previous.interrupt) {
    await expect(execute('bash', [harness], { env: { ...env, INTERRUPT: previous.interrupt } }))
      .rejects.toMatchObject(previous.interrupt === 'KILL' ? { signal: 'SIGKILL' } : { code: 1, signal: null });
    if ((previous.at ?? 'swap') === 'swap') expect(readFileSync(path.join(install, 'version.txt'), 'utf8').trim()).toBe(pair.from);
    rmSync(path.join(dir, 'health'), { force: true });
    if (previous.retry === 'rejectedMigration') {
      for (const name of Object.keys(migrations)) writeFileSync(path.join(release, `supabase/migrations/${name}.sql`), 'select missing_column;');
    }
    if (previous.retry === 'failedTrial') env.PROBE_CASE = 'crash';
    mkdirSync(path.join(dir, 'scratch'), { recursive: true });
  }
  const code = await execute('bash', [harness], {
    env,
  }).then(() => 0).catch((error: { code: number }) => error.code);
  const read = (name: string) => existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), 'utf8') : '';
  return { dir, code, progress: JSON.parse(read('progress.json')), started: read('started'), log: read('upgrade.log') };
}

const tableExists = (table: string) => psql(`SELECT to_regclass('${table}') IS NOT NULL;`) === 't';
/** Tables of this fixture visible in `public` (without RLS) to the parallel Security Advisor lint (SA-0013). */
const publicTablesOf = (tables: string[]) => psql(`SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename IN (${tables.map(table => `'${table.split('.')[1]}'`).join(', ')});`);
const schemaExists = (schema: string) => psql(`SELECT count(*) FROM pg_namespace WHERE nspname = '${schema}';`) === '1';

// Drop each test's schema and registry rows right after it, not once at the end of the file.
afterEach(() => {
  if (cleanupSql.length && SUPABASE_URL && SERVICE_KEY) psql(cleanupSql.splice(0).join('\n'));
});

afterAll(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!SUPABASE_URL || !SERVICE_KEY)('updater migrations in one transaction (real database)', () => {
  it('leaves registry and schema untouched when the second of three migrations fails', async () => {
    const { migrations, names, tables, schema } = await releaseMigrations(true);

    const run = await runUpgrade(migrations);

    expect(run.code).toBe(1);
    const after = await registry();
    for (const name of names) expect(after).not.toContain(name);
    expect(schemaExists(schema)).toBe(false);
    for (const table of tables) expect(tableExists(table)).toBe(false);
    expect(run.started).toBe('old-code');
    expect(run.progress).toMatchObject({ step: 'failed', code: 'migration_failed', rollback: true, details: { migration: names[1] } });
    expect(run.progress.details.cause).toContain(`Migration ${names[1]} failed:`);
    expect(run.progress.details.cause).toContain('does not exist');
    expect(run.progress.message).toContain('All 3 pending migrations of this release were rolled back together');
    expect(run.progress.message).toContain('the shop is running the previous version (2026.11.1) again');
  });

  it('cleanup removes only its own registry rows and schema, never what another run created', () => {
    const version = String(20990000000000 + randomInt(1, 999_999_999) * 10);
    const token = randomUUID().replaceAll('-', '');
    const foreignName = `upgrade_${randomUUID().replaceAll('-', '')}_first`;
    const foreignSchema = `upgrade_test_${token}`;
    psql(`INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('${version}', '${foreignName}');
CREATE SCHEMA ${foreignSchema};
COMMENT ON SCHEMA ${foreignSchema} IS '${randomUUID()}';`);
    try {
      psql(fixtureCleanupSql(token, randomUUID(), [version]));
      expect(psql(`SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '${version}' AND name = '${foreignName}';`)).toBe('1');
      expect(schemaExists(foreignSchema)).toBe(true);
    } finally {
      psql(`DELETE FROM supabase_migrations.schema_migrations WHERE version = '${version}' AND name = '${foreignName}';
DROP SCHEMA IF EXISTS ${foreignSchema};`);
    }
  });

  it('applies and records all three migrations together when they succeed', async () => {
    const { migrations, names, tables } = await releaseMigrations(false);

    const run = await runUpgrade(migrations);

    expect(run.code, run.log).toBe(0);
    expect(run.progress.step).toBe('done');
    expect(await registry()).toEqual(expect.arrayContaining(names));
    for (const table of tables) expect(tableExists(table)).toBe(true);
    expect(publicTablesOf(tables)).toBe('0');
    expect(psql(`SELECT count(*) FROM ${tables[0]} WHERE note IS NULL;`)).toBe('1');
    expect(run.started).toBe('new-code');
  });

  it('waits for a migration still running when the client disconnects', async () => {
    const { migrations, names } = await releaseMigrations(false);
    migrations[names[0]] += 'SELECT pg_sleep(2);';
    const proxy = await startProxy({ dropDuringMigration: true });
    try {
      const run = await runUpgrade(migrations, proxy.url, 'delayedCommit');
      expect(JSON.parse((await proxy.committed())!).success).toBe(true);
      expect(await registry()).toEqual(expect.arrayContaining(names));
      expect(run.log).toContain('registry shows none');
      expect(run.started).toBe('new-code');
      expect(run.log).toContain('registry shows all 3');
      expect(run.progress.step).toBe('done');
    } finally { await proxy.close(); }
  });

  it('restores previous code after HTTP 504 and two empty readings', async () => {
    const { migrations } = await releaseMigrations(true);
    const proxy = await startProxy({ replyAfterCommit: { status: 504, body: 'Gateway timeout' } });
    try {
      const run = await runUpgrade(migrations, proxy.url);
      expect(run.log.match(/registry shows none/g)).toHaveLength(2);
      expect(run.started).toBe('old-code');
      expect(run.progress.message).toContain('The database API answered HTTP 504');
      expect(run.progress.rollback).toBe(true);
    } finally { await proxy.close(); }
  });

  it('starts the new version when the connection drops after COMMIT', async () => {
    const { migrations, tables } = await releaseMigrations(false);
    const proxy = await startProxy({ dropAfterCommit: true });
    try {
      const run = await runUpgrade(migrations, proxy.url);
      expect(run.code, run.log).toBe(0);
      expect(run.progress.step).toBe('done');
      expect(run.started).toBe('new-code');
      expect(await registry()).toEqual(expect.arrayContaining(Object.keys(migrations)));
      for (const table of tables) expect(tableExists(table)).toBe(true);
      expect(run.log).toContain('registry shows all 3 migrations applied');
    } finally {
      await proxy.close();
    }
  });

  it.each([
    ['a lost answer', { dropAfterCommit: true }],
    ['a gateway error with a database-like body', { replyAfterCommit: { status: 502, body: JSON.stringify({ code: 'GW_AFTER_COMMIT', details: null, hint: null, message: 'upstream closed' }) } }],
    ['success:false', { replyAfterCommit: { status: 200, body: '{"success":false,"message":"reported failure"}' } }],
  ] as const)('reports an unknown outcome and starts no code after COMMIT, %s and a malformed registry read', async (_, reply) => {
    const { migrations, tables } = await releaseMigrations(false);
    const proxy = await startProxy({ ...reply, registryAfterCommit: '{}' });
    try {
      const run = await runUpgrade(migrations, proxy.url);
      expect(run.code).toBe(1);
      expect(run.started).toBe('');
      expect(run.progress).toMatchObject({ step: 'failed', code: 'migration_state_unknown', rollback: false });
      expect(run.progress.message).not.toContain('as it was before the update');
      expect(await registry()).toEqual(expect.arrayContaining(Object.keys(migrations)));
      for (const table of tables) expect(tableExists(table)).toBe(true);
    } finally {
      await proxy.close();
    }
  });
});

// Opt-in only. Start from the disposable stack at the previous release, without seed data.
describe.skipIf(process.env.SELLF_RETURN_TEST !== 'sellf-kb2')('database return on failed startup', () => {
  const restore = (dir: string) => {
    mkdirSync(path.join(dir, 'scratch'), { recursive: true });
    return execute('bash', ['-c', 'bash "$FIXTURE_DIR/harness.sh" <<< RESTORE'], {
      env: { ...process.env, FIXTURE_DIR: dir, MANUAL_RETURN: 'true', PATH: `${dir}/bin:${process.env.PATH}` },
    });
  };

  it('keeps a payment completed after the manual export and requests a fresh backup', async () => {
    expect(getTestDatabaseContainer()).toBe('supabase_db_sellf-kb2');
    const token = 'cs_' + randomUUID().replaceAll('-', '');
    let exported = false;
    const proxy = await startProxy({ async intercept(rpc, body) {
      if (rpc === 'sellf_export' && body.tbl === 'finish') exported = true;
      if (rpc === 'sellf_return' && body.preview === false && exported) {
        psql(`update public.payment_transactions set status='completed' where status='pending' and session_id='${token}'`);
      }
    } });
    try {
      const run = await runUpgrade({ [pair.toMigration]: migrationSql(pair.toMigration) }, proxy.url, 'manual');
      expect(run.code, run.log).toBe(0);
      exported = false;
      await returnListed(SUPABASE_URL, SERVICE_KEY);
      psql(`insert into public.payment_transactions(customer_email,amount,currency,session_id,status)
        values ('${token}@kb2.test',100,'PLN','${token}','pending'), ('other${token}@kb2.test',100,'PLN','${token}_other','pending');
        update public.payment_transactions set status='completed' where session_id='${token}_other'`);
      await expect(restore(run.dir)).rejects.toMatchObject({ code: 1, stdout: expect.stringMatching(/changed.*Run the command again/) });
      expect(psql(`select status from public.payment_transactions where session_id='${token}'`)).toBe('completed');
      expect(await registry()).toContain(pair.toMigration);
      expect((await restore(run.dir)).stdout).toContain('Database restored.');
    } finally {
      await proxy.close();
      if ((await registry()).includes(pair.toMigration)) {
        psql("begin; set local request.jwt.claim.role='service_role'; select public.sellf_return(false,public.sellf_return(true)); commit;");
      }
    }
  }, 120_000);

  const installed = (dir: string, file: string) => readFileSync(path.join(dir, 'install', file), 'utf8').trim();
  const left = (dir: string) => ['MAINTENANCE', '.sellf-swap'].filter(file => existsSync(path.join(dir, 'install', file)));
  const server = '.next/standalone/admin-panel/server.js';

  it.each([
    ['KILL', 'swap', pair.fromMigration], ['TERM', 'swap', pair.fromMigration], ['KILL', 'swapped', pair.fromMigration],
    ['KILL', 'migrated', pair.toMigration], ['KILL', 'rollback', pair.fromMigration],
  ] as const)('SIG%s at %s, retry, new version fails: the previous server runs', async (interrupt, at, database) => {
    expect(getTestDatabaseContainer()).toBe('supabase_db_sellf-kb2');
    try {
      const run = await runUpgrade({ [pair.toMigration]: migrationSql(pair.toMigration) }, SUPABASE_URL, 'startupFailure', { interrupt, at });
      expect((await registry()).at(-1), run.log).toBe(database);
      expect(run.started.endsWith('new-codeold-code'), run.log).toBe(true);
      expect(installed(run.dir, server)).toBe('old-code');
      expect(installed(run.dir, 'version.txt')).toBe(pair.from);
      expect(left(run.dir), run.log).toEqual([]);
    } finally {
      if ((await registry()).includes(pair.toMigration)) await resetTo(pair.fromMigration);
    }
  }, 300_000);

  it.each(['rejectedMigration', 'failedTrial'] as const)('keeps the previous server when the retry has a %s', async retry => {
    expect(getTestDatabaseContainer()).toBe('supabase_db_sellf-kb2');
    const timeout = () => psql(`select coalesce((select format('set statement_timeout = %L', option_value)
      from pg_options_to_table(proconfig) where option_name='statement_timeout'), 'reset statement_timeout')
      from pg_proc where oid='public.apply_migration(text,text,text)'::regprocedure`);
    const before = timeout();
    try {
      const run = await runUpgrade({ [pair.toMigration]: migrationSql(pair.toMigration) }, SUPABASE_URL, 'startupFailure',
        { interrupt: 'KILL', at: 'swapped', retry });
      expect(run.code, run.log).toBe(1);
      expect((await registry()).at(-1)).toBe(pair.fromMigration);
      expect(run.started, run.log).toBe('old-code');
      expect(installed(run.dir, server)).toBe('old-code');
      expect(installed(run.dir, 'version.txt')).toBe(pair.from);
      expect(left(run.dir), run.log).toEqual([]);
    } finally {
      psql(`alter function public.apply_migration(text,text,text) ${before}`);
      expect(timeout()).toBe(before);
    }
  }, 120_000);

  it('runs the new version after a retried swap and keeps the previous one in the backup', async () => {
    expect(getTestDatabaseContainer()).toBe('supabase_db_sellf-kb2');
    try {
      const run = await runUpgrade({ [pair.toMigration]: migrationSql(pair.toMigration) }, SUPABASE_URL, 'manual', { interrupt: 'KILL', at: 'swapped' });
      expect(run.code, run.log).toBe(0);
      expect(run.started).toBe('new-code');
      expect(installed(run.dir, 'version.txt')).toBe(pair.to);
      expect(installed(run.dir, `.backup/${server}`)).toBe('old-code');
      expect(left(run.dir), run.log).toEqual([]);
    } finally {
      if ((await registry()).includes(pair.toMigration)) await resetTo(pair.fromMigration);
    }
  }, 300_000);

  it('finishes only the code on retry after a lost manual response and an unavailable registry', async () => {
    expect(getTestDatabaseContainer()).toBe('supabase_db_sellf-kb2');
    let lost = false;
    const proxy = await startProxy({ async intercept(rpc, body) {
      if (rpc === 'sellf_return' && body.preview === false) { lost = true; return 'drop'; }
      if (lost && rpc === 'get_migration_status') { lost = false; return { reply: '{}' }; }
    } });
    try {
      const run = await runUpgrade({ [pair.toMigration]: migrationSql(pair.toMigration) }, proxy.url, 'manual');
      expect(run.code, run.log).toBe(0);
      await expect(restore(run.dir)).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('could not be verified') });
      expect((await registry()).at(-1)).toBe(pair.fromMigration);
      expect(schemaExists('sellf_backup')).toBe(false);
      const retry = await restore(run.dir);
      expect(retry.stdout).toContain('Restoring the matching code');
      expect(retry.stdout).not.toContain('Verified current backup');
      expect(readFileSync(path.join(run.dir, 'started'), 'utf8')).toBe('new-codeold-code');
    } finally { await proxy.close(); }
  }, 120_000);

  it('leaves the installed release intact when only its registry row is missing', async () => {
    expect(getTestDatabaseContainer()).toBe('supabase_db_sellf-kb2');
    const run = await runUpgrade({ [pair.toMigration]: migrationSql(pair.toMigration) }, SUPABASE_URL, 'manual');
    try {
      expect(run.code, run.log).toBe(0);
      psql(`delete from supabase_migrations.schema_migrations where version='${pair.toVersion}'`);
      await expect(restore(run.dir)).rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(/could not verify/i) });
      expect(readFileSync(path.join(run.dir, 'install/version.txt'), 'utf8').trim()).toBe(pair.to);
      expect(readFileSync(path.join(run.dir, 'started'), 'utf8')).toBe('new-code');
      expect(psql("select to_regclass('public.shop_logo') is not null, to_regnamespace('sellf_backup') is not null")).toBe('t|t');
      // Discarding the return point also leaves the new release installed.
      psql('set client_min_messages=error; drop function public.sellf_return(boolean,jsonb); drop schema sellf_backup cascade;');
      await expect(restore(run.dir)).rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(/could not verify/i) });
      expect(readFileSync(path.join(run.dir, 'install/version.txt'), 'utf8').trim()).toBe(pair.to);
      expect(schemaExists('sellf_backup')).toBe(false);
    } finally { await resetTo(pair.fromMigration); }
  }, 300_000);

  it('restarts on a failed manual export and saves the last payment before return', async () => {
    const db = getTestDatabaseContainer();
    expect(db).toBe('supabase_db_sellf-kb2');
    const version = pair.toMigration;
    const token = 'cs_' + randomUUID().replaceAll('-', '');
    const run = await runUpgrade({ [version]: readFileSync(`../supabase/migrations/${version}.sql`, 'utf8') }, SUPABASE_URL, 'manual');
    const { dir } = run;
    try {
      expect(run.code, run.log).toBe(0);
      // Complete another order first so the preview already includes tables written by payment triggers.
      psql(`insert into public.payment_transactions(customer_email,amount,currency,session_id,status)
        values ('${token}@kb2.test',100,'PLN','${token}','pending'), ('other${token}@kb2.test',100,'PLN','${token}_other','pending');
        update public.payment_transactions set status='completed' where session_id='${token}_other'`);
      writeFileSync(path.join(dir, 'bin/pm2'), `#!/bin/bash
case "$1" in
  stop) test -f "$FIXTURE_DIR/install/MAINTENANCE" || exit 1
    echo stopped > "$FIXTURE_DIR/state"
    if [ "$DISK" = ok ]; then
      docker exec ${db} psql -U postgres -c "update public.payment_transactions set status='completed' where status='pending' and session_id='${token}'"
    fi ;;
  restart|start) echo online > "$FIXTURE_DIR/state" ;;
  jlist) echo '[{"name":"sellf-fixture","pm2_env":{"status":"'$(cat "$FIXTURE_DIR/state")'"}}]' ;;
esac`);
      const restore = async (disk: string) => {
        mkdirSync(path.join(dir, 'scratch'), { recursive: true });
        return execute('bash', ['-c', 'bash "$FIXTURE_DIR/harness.sh" <<< RESTORE'], {
          env: { ...process.env, FIXTURE_DIR: dir, MANUAL_RETURN: 'true', DISK: disk, PATH: `${dir}/bin:${process.env.PATH}` },
        });
      };
      writeFileSync(path.join(dir, 'bin/df'), '#!/bin/bash\nif [ "$DISK" = ok ]; then /bin/df "$@"; else echo "disk 0 0 1"; fi\n', { mode: 0o755 });
      await expect(restore('full')).rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(/backup.*MiB/) });
      expect(readFileSync(path.join(dir, 'state'), 'utf8').trim()).toBe('online');
      expect(existsSync(path.join(dir, 'install/MAINTENANCE'))).toBe(false);
      expect(psql(`select status from public.payment_transactions where session_id='${token}'`)).toBe('pending');
      const { stdout } = await restore('ok');
      const file = stdout.match(/Verified current backup: (.+)/)![1];
      const row = gunzipSync(readFileSync(file)).toString().split('\n')
        .find(line => line.includes('public__payment_transactions') && JSON.parse(line)[1].session_id === token);
      expect(JSON.parse(row!)[1].status).toBe('completed');
      expect(await registry()).not.toContain(version);
    } finally {
      if ((await registry()).includes(version)) {
        psql("begin; set local request.jwt.claim.role='service_role'; select public.sellf_return(false,public.sellf_return(true)); commit;");
      }
    }
  }, 120_000);

  it.each(['before', 'after'] as const)('settles a dropped response %s commit', async fault => {
    expect(getTestDatabaseContainer()).toBe('supabase_db_sellf-kb2');
    const version = pair.toMigration;
    const original = await registry();
    expect(original.some(row => row.startsWith(pair.toVersion))).toBe(false);
    const token = randomUUID().replaceAll('-', '');
    const email = `${token}@kb2.test`;
    const order = (suffix: string) => `insert into public.payment_transactions(order_number,customer_email,amount,currency,session_id,provider_payment_ref)
      values (${randomInt(10000000, 20000000)},'${email}',100,'PLN','cs_${token}${suffix}','pi_${token}${suffix}')`;
    psql(`begin; ${order('a')};
      insert into public.products(name,slug) values ('fixture','${token}');
      insert into public.shop_config(shop_name) values ('${token}'); commit;`);
    cleanupSql.push(`delete from public.payment_transactions where customer_email='${email}';
      delete from public.products where slug='${token}'; delete from public.shop_config where shop_name='${token}';`);
    const checks: string[] = [];
    const proxy = await startProxy({ returnFault: fault, timeoutPage: fault === 'after', checkReturn() {
      for (const change of [
        order('b'),
        `update public.payment_transactions set refunded_amount=10 where customer_email='${email}'`,
        `insert into auth.users(id,email) values(gen_random_uuid(),'${email}')`,
        `update public.products set price=5 where slug='${token}'`,
        `update public.shop_config set shop_name='changed' where shop_name='${token}'`,
        `delete from public.products where slug='${token}'`,
        'create table public.seller_extra(id int)',
        'alter table public.products add column seller_note text',
        'create function public.seller_extra() returns int language sql as $$select 1$$',
      ]) {
        checks.push(psql(`begin; set local request.jwt.claim.role='service_role'; ${change};
          do $check$ begin perform public.sellf_return(false);
          exception when raise_exception then perform set_config('test.refusal',sqlerrm,true); end $check$;
          select current_setting('test.refusal',true); rollback;`));
      }
      checks.push(psql(`begin; set local request.jwt.claim.role='service_role';
        do $check$ declare shown jsonb := public.sellf_return(true); begin
          ${order('late')};
          begin perform public.sellf_return(false,shown);
          exception when raise_exception then perform set_config('test.refusal',sqlerrm,true); end;
        end $check$;
        select current_setting('test.refusal',true); rollback;`));
      checks.push(psql(`select bool_and(not has_schema_privilege(r,'sellf_backup','usage')
        and not has_function_privilege(r,'public.sellf_return(boolean,jsonb)','execute'))
        from unnest(array['anon','authenticated']) r`));
    } });
    try {
      const result = await runUpgrade({ [version]: readFileSync(`../supabase/migrations/${version}.sql`, 'utf8') }, proxy.url, 'startupFailure');
      if (fault === 'after') expect(result.log).toContain('SQLSTATE 57014');
      else expect(result.progress.message).toMatch(/running.*2026\.12\.7.*orders are safe.*Run the update again/i);
      expect(result.log).not.toContain('private row contents');
      expect(result.log).toContain(fault === 'before' ? 'Database remains upgraded' : 'Database restored.');
      expect(result.started).toBe('new-codeold-code');
      expect(checks.pop()).toBe('t');
      expect(checks.pop()).toContain('Data changed since preview');
      expect(checks).toHaveLength(9);
      for (const check of checks.slice(0, 6)) expect(check).toMatch(/Data changed/);
      for (const check of checks.slice(6)) expect(check).toMatch(/Structure changed: .*seller_/);
      if (fault === 'before') {
        // The lost request left the upgraded shop running. Accept a later
        // return explicitly and verify that the new account still signs in.
        const password = randomUUID() + 'aA1!';
        const headers = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
        const account = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
          method: 'POST', headers, body: JSON.stringify({ email, password, email_confirm: true }),
        });
        expect(account.ok).toBe(true);
        const { id } = await account.json();
        try {
          psql(`${order('manual')};`);
          const summary = psql(`begin; set local request.jwt.claim.role='service_role';
            select public.sellf_return(true); commit;`);
          expect(summary).toContain('"orders": 1');
          expect(summary).toContain('"accounts": 1');
          psql(`begin; set local request.jwt.claim.role='service_role'; set local client_min_messages=error;
            select public.sellf_return(false,public.sellf_return(true)); commit;`);
          const login = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
            method: 'POST', headers, body: JSON.stringify({ email, password }),
          });
          expect(login.ok).toBe(true);
          expect((await login.json()).user.id).toBe(id);
        } finally {
          const removed = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers });
          expect(removed.ok).toBe(true);
        }
      }
    } finally {
      await proxy.close();
      if ((await registry()).includes(version)) {
        psql("begin; set local request.jwt.claim.role='service_role'; select public.sellf_return(false); commit;");
      }
    }
    expect(await registry()).toEqual(original);
    expect(psql(`select count(*),sum(amount) from public.payment_transactions where customer_email='${email}'`)).toBe('1|100');
  }, 120_000);

  it('sends a migration with a lost answer once and still returns the database', async () => {
    const version = pair.toMigration;
    let sends = 0;
    let stale = '';
    const before = JSON.stringify((await registry()).map(version => ({ version })));
    const proxy = await startProxy({ async intercept(rpc, body) {
      if (rpc === 'apply_migration' && String(body.migration_version).startsWith(pair.toVersion)) {
        sends++; stale = before; return 'drop';
      }
      // The first reading after the lost answer is taken while the migration still runs.
      if (rpc === 'get_migration_status' && stale) { const reply = stale; stale = ''; return { reply }; }
    } });
    try {
      const result = await runUpgrade({ [version]: readFileSync(`../supabase/migrations/${version}.sql`, 'utf8') }, proxy.url, 'startupFailure');
      expect(sends).toBe(1);
      expect(result.log).not.toContain('Retrying migration');
      expect(result.log).toContain('Database restored.');
      expect(result.started).toBe('new-codeold-code');
    } finally { await proxy.close(); }
  }, 120_000);

  it('brings the shop back when a manual return is interrupted', async () => {
    const version = pair.toMigration;
    const token = 'cs_' + randomUUID().replaceAll('-', '');
    let signal: NodeJS.Signals | 'silence' | 'during return' | undefined;
    let group = 0;
    let closeTerminal = () => {};
    const proxy = await startProxy({ async intercept(rpc, body) {
      if (!signal) return;
      if (signal !== 'during return' && rpc === 'sellf_export' && String(body.tbl).startsWith('public__')) {
        if (signal === 'SIGHUP') closeTerminal();
        if (signal !== 'silence') process.kill(-group, signal);
        return 'hold';
      }
      if (signal === 'during return' && rpc === 'sellf_return' && body.preview === false) {
        process.kill(-group, 'SIGINT');
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    } });
    const { dir, code, log } = await runUpgrade({ [version]: readFileSync(`../supabase/migrations/${version}.sql`, 'utf8') }, proxy.url, 'manual');
    const read = (name: string) => existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), 'utf8').trim() : '';
    writeFileSync(path.join(dir, 'bin/pm2'), `#!/bin/bash
case "$1" in
  stop) [ "\${PM2_CASE:-}" != stopfail ] || exit 1
    [ "\${PM2_CASE:-}" != stopsignal ] || kill -INT 0
    echo stopped > "$FIXTURE_DIR/state" ;;
  restart) [ "\${PM2_CASE:-}" = norestart ] || echo online > "$FIXTURE_DIR/state" ;;
  start) echo online > "$FIXTURE_DIR/state" ;;
  jlist) echo '[{"name":"sellf-fixture","pm2_env":{"status":"'$(cat "$FIXTURE_DIR/state")'"}}]' ;;
esac`);
    const restore = (env: Record<string, string> = {}) => new Promise<{ code: number | string; stderr: string }>(resolve => {
      writeFileSync(path.join(dir, 'state'), 'online');
      mkdirSync(path.join(dir, 'scratch'), { recursive: true });
      const child = spawn('bash', [path.join(dir, 'harness.sh')], { detached: true,
        env: { ...process.env, FIXTURE_DIR: dir, MANUAL_RETURN: 'true', PATH: `${dir}/bin:${process.env.PATH}`, ...env } });
      group = child.pid!;
      let stderr = '';
      closeTerminal = () => { child.stderr.destroy(); child.stdout.destroy(); };
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.stdout.resume();
      const stuck = setTimeout(() => process.kill(-group, 'SIGKILL'), 20_000);
      child.on('exit', (status, killed) => { clearTimeout(stuck); resolve({ code: status ?? killed!, stderr }); });
      child.stdin.end('RESTORE\n');
    });
    const cancelled = async () => {
      expect(read('state')).toBe('online');
      expect(existsSync(path.join(dir, 'install/MAINTENANCE'))).toBe(false);
      expect(psql(`select status from public.payment_transactions where session_id='${token}'`)).toBe('pending');
      expect(readdirSync(path.join(dir, 'install/.database-backups')).filter(name => !name.endsWith('.jsonl.gz'))).toEqual([]);
      expect(await registry()).toContain(version);
    };
    try {
      expect(code, log).toBe(0);
      psql(`insert into public.payment_transactions(customer_email,amount,currency,session_id,status)
        values ('${token}@kb2.test',100,'PLN','${token}','pending')`);
      for (const name of ['SIGINT', 'SIGHUP', 'SIGTERM'] as const) {
        signal = name;
        const result = await restore();
        expect(result.code, name).toBe(1);
        if (name !== 'SIGHUP') expect(result.stderr).toMatch(/Interrupted\..*Restarted sellf-fixture/);
        expect(JSON.parse(read('progress.json'))).toMatchObject({ step: 'failed', message: expect.stringContaining('Interrupted.') });
        await cancelled();
      }
      signal = 'silence';
      expect(await restore({ RPC_TIMEOUT_SECONDS: '3' })).toMatchObject({ code: 1, stderr: expect.stringContaining('Restarted sellf-fixture') });
      await cancelled();
      signal = undefined;
      const refused = await restore({ PM2_CASE: 'stopfail' });
      expect(refused.stderr).toContain(JSON.parse(read('progress.json')).message);
      expect(refused.stderr).toContain('PM2 could not stop sellf-fixture');
      signal = 'SIGINT';
      expect((await restore({ PM2_CASE: 'norestart' })).stderr).toContain('pm2 start sellf-fixture');
      expect(read('install/.sellf-swap')).toBe('sellf-fixture');
      signal = 'during return';
      expect(await restore()).toMatchObject({ code: 0 });
      expect(await registry()).not.toContain(version);
      expect([read('state'), read('install/version.txt')]).toEqual(['online', pair.from]);
      // The database is already back: an interrupt must not leave the newer code on it.
      signal = undefined;
      writeFileSync(path.join(dir, 'install/version.txt'), `${pair.to}\n`);
      expect(await restore({ PM2_CASE: 'stopsignal' })).toMatchObject({ code: 0 });
      expect([read('state'), read('install/version.txt')]).toEqual(['online', pair.from]);
    } finally {
      await proxy.close();
      if ((await registry()).includes(version)) {
        psql("begin; set local request.jwt.claim.role='service_role'; select public.sellf_return(false,public.sellf_return(true)); commit;");
      }
    }
  }, 240_000);

  const migrationSql = (name: string) => readFileSync(`../supabase/migrations/${name}.sql`, 'utf8');
  const order = readFileSync('../supabase/migration-order.txt', 'utf8').split('\n');
  const olderMigration = order[order.indexOf(`${pair.fromMigration}.sql`) - 1].replace('.sql', '');
  const olderRelease = olderMigration.split('_release_')[1].replaceAll('_', '.');

  /** Rebuilds the disposable database at one release, never another stack. */
  async function resetTo(migration: string) {
    expect(getTestDatabaseContainer()).toBe('supabase_db_sellf-kb2');
    expect(readFileSync('../supabase/config.toml', 'utf8')).toContain('project_id = "sellf-kb2"');
    execFileSync('supabase', ['db', 'reset', '--version', migration.split('_')[0], '--no-seed', '--workdir', '..'], { stdio: 'ignore' });
    for (let i = 0; i < 100; i++) {
      if (await registry().then(() => true, () => false)) return;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('API did not come back after the reset');
  }

  /** A buyer with a paid order, its line and the granted access. */
  function seedShop() {
    const token = randomUUID().replaceAll('-', '');
    const user = randomUUID(), product = randomUUID(), payment = randomUUID();
    psql(`begin; insert into auth.users(id,email) values('${user}','${token}@kb2.test');
      insert into public.products(id,name,slug,price,auto_grant_duration_days) values('${product}','Course','${token}',100,30);
      insert into public.payment_transactions(id,user_id,product_id,customer_email,amount,currency,session_id,status)
        values('${payment}','${user}','${product}','${token}@kb2.test',10000,'PLN','cs_${token}','completed');
      insert into public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
        values('${payment}','${product}','main_product',1,100,100,'PLN','Course');
      insert into public.user_product_access(user_id,product_id) values('${user}','${product}') on conflict do nothing; commit;`);
    cleanupSql.push(`delete from public.user_product_access where user_id='${user}';
      delete from public.payment_transactions where id='${payment}';
      delete from public.products where id='${product}'; delete from auth.users where id='${user}';`);
    const rows = () => ['products', 'payment_transactions', 'payment_line_items', 'user_product_access']
      .map(table => psql(`select jsonb_agg(to_jsonb(t) order by t.id) from public.${table} t`));
    expect(rows()).not.toContain('');
    return { user, product, rows };
  }

  /** Catalog fingerprint and every grant, computed by the updater's own functions. */
  function structure() {
    const sql = (name: string) => readFileSync(`../supabase/upgrade/${name}.sql`, 'utf8');
    const acl = sql('guard').split('-- Compare the installed structure')[0];
    return psql(`begin; set local search_path=''; set local client_min_messages=error; create schema sellf_backup;
      ${sql('catalog')} ${acl} select sellf_backup.catalog(); select sellf_backup.acl_snapshot(); rollback;`);
  }

  it('returns a shop that already went through the previous update, rows unchanged', async () => {
    const tag = `v${pair.from}`;
    const old = mkdtempSync(path.join(tmpdir(), 'sellf-previous-'));
    directories.push(old);
    execFileSync('bash', ['-c', `git -C .. archive ${tag} admin-panel/scripts/upgrade.sh supabase/upgrade | tar -x -C '${old}'`]);
    await resetTo(olderMigration);
    const earlier = await runUpgrade({ [pair.fromMigration]: migrationSql(pair.fromMigration) }, SUPABASE_URL, 'manual',
      { script: path.join(old, 'admin-panel/scripts/upgrade.sh'), upgradeDir: path.join(old, 'supabase/upgrade'), from: olderRelease, to: pair.from });
    expect(earlier.code, earlier.log).toBe(0);
    expect(psql(`select to_regnamespace('sellf_backup') is not null, to_regprocedure('public.sellf_return(boolean,jsonb)') is not null`)).toBe('t|t');
    const { rows } = seedShop();
    const before = rows();
    const run = await runUpgrade({ [pair.toMigration]: migrationSql(pair.toMigration) }, SUPABASE_URL, 'startupFailure');
    expect(run.log).toContain('Database restored.');
    expect(run.started).toBe('new-codeold-code');
    expect((await registry()).at(-1)).toContain(pair.fromVersion);
    expect(rows()).toEqual(before);
  }, 300_000);

  it('keeps a new logo and renewal from the automatic return, then returns them on request', async () => {
    const { user, product, rows } = seedShop();
    const before = { rows: rows(), structure: structure() };
    const run = await runUpgrade({ [pair.toMigration]: migrationSql(pair.toMigration) }, SUPABASE_URL, 'manual');
    try {
      expect(run.code, run.log).toBe(0);
      psql(`begin; set local request.jwt.claim.role='service_role';
        select public.set_shop_logo('${Buffer.from('logo').toString('base64')}','${user}');
        update public.products set renewal_enabled=true, renewal_duration_days=30 where id='${product}'; commit;`);
      expect(() => psql(`begin; set local request.jwt.claim.role='service_role'; select public.sellf_return(false); commit;`))
        .toThrow('Data changed');
      writeFileSync(path.join(run.dir, 'bin/pm2'), `#!/bin/bash
case "$1" in
  stop) echo stopped > "$FIXTURE_DIR/state" ;;
  restart|start) echo online > "$FIXTURE_DIR/state" ;;
  jlist) echo '[{"name":"sellf-fixture","pm2_env":{"status":"'$(cat "$FIXTURE_DIR/state")'"}}]' ;;
esac`);
      const { stdout } = await restore(run.dir);
      expect(stdout).toMatch(/Changed tables: .*public\.products.*public\.shop_logo/);
      expect(stdout).toContain('Database restored.');
      expect((await registry()).at(-1)).toContain(pair.fromVersion);
      expect(rows()).toEqual(before.rows);
      expect(structure()).toBe(before.structure);
    } finally {
      if ((await registry()).some(version => version.startsWith(pair.toVersion))) await resetTo(pair.fromMigration);
    }
  }, 300_000);

  it.each([
    ['a compatible database', '', /^Upgrade to \S+ completed successfully!$/],
    ['a database with its own table', 'create table public.seller_extra(id int)',
      /completed successfully! Automatic database return is not available: the database differs from this release at .*seller_extra.*\. Backup: .*\.jsonl\.gz$/],
  ] as const)('says after a successful update of %s whether the database can return', async (_, drift, message) => {
    if (drift) psql(drift);
    try {
      const run = await runUpgrade({ [pair.toMigration]: migrationSql(pair.toMigration) }, SUPABASE_URL, 'manual');
      expect(run.code, run.log).toBe(0);
      expect(run.progress.message).toMatch(message);
    } finally {
      psql('drop table if exists public.seller_extra');
      await resetTo(pair.fromMigration);
    }
  }, 300_000);

  it('updates a shop two releases behind with the file backup only', async () => {
    await resetTo(olderMigration);
    try {
      const run = await runUpgrade({ [pair.fromMigration]: migrationSql(pair.fromMigration), [pair.toMigration]: migrationSql(pair.toMigration) },
        SUPABASE_URL, 'startupFailure', { from: olderRelease });
      expect(run.log).toContain(`Automatic database return unavailable: this update did not start from ${pair.from}. Backup: `);
      expect(run.progress.message).toContain(`Database remains upgraded. Automatic database return is not available: this update did not start from ${pair.from}. Backup: `);
      expect(run.log).toContain('Database remains upgraded');
      expect((await registry()).filter(version => version >= pair.fromVersion && version < '2099')).toHaveLength(2);
    } finally { await resetTo(pair.fromMigration); }
  }, 300_000);
});
