/** Real shell/HTTP regression for SQL transport and failed-upgrade code restoration.
 * @see admin-panel/scripts/upgrade.sh
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMaintenanceFilePath } from '@/lib/maintenance/file';
import { freePort, pm2Health, probeServer, quickSleep } from './fixtures/startup-probe';

const execute = promisify(execFile);
const source = readFileSync(path.resolve(__dirname, '../../../scripts/upgrade.sh'), 'utf8');
const directories: string[] = [];

interface FixtureOptions {
  probe?: 'no-env' | 'isolated' | 'occupied' | 'hang' | 'signal' | 'crash';
  legacyEnv?: string;
  sql?: string;
  status?: number;
  body?: string;
  statusBody?: string;
  statusCode?: number;
  withoutJq?: boolean;
  healthFailure?: boolean;
  payloadFailure?: boolean;
  migrations?: Record<string, string>;
  installedMigrations?: string[];
  /** Close the apply_migration connection without any response (result unknown). */
  applyDrop?: boolean;
  /** Registry answer once apply_migration was called: 'all' release versions, or a raw status/body. */
  statusAfterApply?: 'all' | { code: number; body: string };
  /** Write .env.local values in double quotes, as dotenv allows. */
  quotedEnv?: boolean;
  /** curl exits with this code for apply_migration without sending the request. */
  applyCurlExit?: number;
  /** PM2 stop: exit code and the state the process is left in (default: exit 0, stopped). */
  pm2Stop?: { exit?: number; state?: 'online' | 'stopped' };
  /** PM2 restart: exit code and the state the process is left in (default: exit 0, online). */
  pm2Restart?: { exit?: number; state?: 'online' | 'stopped' };
  /** pm2 jlist prints something that is not a process list. */
  pm2JlistBroken?: boolean;
  /** Content of the maintenance file before the update starts (absent when undefined). */
  maintenanceBefore?: string;
  /** Where the app reads the maintenance file: absolute, or relative to the install dir (default MAINTENANCE). */
  maintenancePath?: string;
  /** Extra .env.local lines. */
  envLocal?: string;
  /** Extra environment of the updater process. */
  processEnv?: Record<string, string>;
  /** Someone replaces the maintenance file with this content while PM2 stops the old version. */
  replaceMaintenanceOnStop?: string;
}

async function runUpgrade(options: FixtureOptions = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sellf-streaming-'));
  directories.push(dir);
  const requests: Record<string, string>[] = [];
  let statusReadsAfterApply = 0;
  let statusReads = 0;
  const apiKeys = new Set<string>();
  const server = createServer(async (request, response) => {
    if (request.url?.includes('/rest/v1/rpc/')) apiKeys.add(String(request.headers.apikey));
    if (request.url?.endsWith('/get_migration_status')) {
      statusReads++;
      const after = requests.length > 0 ? options.statusAfterApply : undefined;
      if (after) statusReadsAfterApply++;
      if (after === 'all') {
        response.end(JSON.stringify(Object.keys(options.migrations ?? { '20261110235900_fixture': '' }).map(version => ({ version }))));
      } else if (after) {
        response.writeHead(after.code);
        response.end(after.body);
      } else {
        response.writeHead(options.statusCode ?? 200);
        response.end(options.statusBody ?? '[]');
      }
    } else if (request.url?.endsWith('/apply_migration')) {
      let body = '';
      for await (const chunk of request) body += chunk;
      if (body) requests.push(JSON.parse(body));
      if (options.applyDrop) {
        request.socket.destroy();
        return;
      }
      response.writeHead(options.status ?? 200);
      response.end(options.body ?? '{"success":true}');
    } else {
      if (options.healthFailure) response.writeHead(503);
      response.end('healthy');
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  const port = options.probe === 'occupied' ? address.port : await freePort();
  const install = path.join(dir, 'install');
  const release = path.join(dir, 'release');
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(path.join(dir, 'scratch'));
  for (const [folder, code] of [[install, 'old-code'], [release, 'new-code']]) {
    mkdirSync(path.join(folder, '.next/standalone/admin-panel'), { recursive: true });
    mkdirSync(path.join(folder, '.next/static'));
    mkdirSync(path.join(folder, '.next/standalone/admin-panel/.next'));
    mkdirSync(path.join(folder, 'public'));
    mkdirSync(path.join(folder, 'supabase/migrations'), { recursive: true });
    mkdirSync(path.join(folder, 'scripts'));
    writeFileSync(path.join(folder, '.next/standalone/admin-panel/server.js'), folder === release ? probeServer : code);
    writeFileSync(path.join(folder, 'public/asset.txt'), code);
    writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ version: code }));
    writeFileSync(path.join(folder, 'version.txt'), code);
    writeFileSync(path.join(folder, 'bun.lock'), code);
    writeFileSync(path.join(folder, 'scripts/upgrade.sh'), code);
  }
  const migrations = options.migrations ?? { '20261110235900_fixture': options.sql ?? 'SELECT 1;\n\n' };
  for (const [name, sql] of Object.entries(migrations)) {
    writeFileSync(path.join(release, `supabase/migrations/${name}.sql`), sql);
  }
  for (const name of options.installedMigrations ?? []) {
    writeFileSync(path.join(install, `supabase/migrations/${name}.sql`), 'SELECT 1;');
  }
  const quote = options.quotedEnv ? '"' : '';
  const maintenanceFile = path.resolve(install, options.maintenancePath ?? 'MAINTENANCE');
  mkdirSync(path.dirname(maintenanceFile), { recursive: true });
  if (options.maintenanceBefore !== undefined) writeFileSync(maintenanceFile, options.maintenanceBefore);
  if (options.replaceMaintenanceOnStop !== undefined) writeFileSync(path.join(dir, 'replacement'), options.replaceMaintenanceOnStop);
  if (options.probe !== 'no-env') writeFileSync(path.join(install, '.env.local'), `SUPABASE_URL=${quote}http://127.0.0.1:${address.port}${quote}\nSUPABASE_SERVICE_ROLE_KEY=${quote}fixture-key${quote}\nPORT=${quote}${port}${quote}\n${options.envLocal ?? ''}`);
  if (options.legacyEnv) {
    mkdirSync(path.join(install, '.backup'));
    for (const file of ['.backup/.env.local', '.backup/.env.local.bak', '.next/standalone/admin-panel/.env.local']) {
      writeFileSync(path.join(install, file), options.legacyEnv);
    }
  }
  let systemPath = process.env.PATH ?? '';
  if (options.withoutJq) {
    const system = path.join(dir, 'system');
    mkdirSync(system);
    for (const folder of ['/usr/bin', '/bin', '/usr/sbin', '/sbin']) {
      for (const name of readdirSync(folder)) {
        if (name !== 'jq' && !existsSync(path.join(system, name))) symlinkSync(path.join(folder, name), path.join(system, name));
      }
    }
    symlinkSync(process.execPath, path.join(system, 'node'));
    systemPath = system;
  }
  for (const command of options.withoutJq ? ['curl'] : ['jq', 'curl']) {
    const executable = execFileSync('which', [command], { encoding: 'utf8' }).trim();
    // Enforce Linux MAX_ARG_STRLEN on macOS too; still execute real jq/curl.
    writeFileSync(path.join(bin, command), `#!/bin/bash
for argument in "$@"; do
  if [ "\${#argument}" -ge 131072 ]; then echo 'Argument list too long' >&2; exit 126; fi
done
${command === 'jq' && options.payloadFailure ? 'for argument in "$@"; do [ "$argument" != "--rawfile" ] || exit 9; done' : ''}
${command === 'curl' && options.applyCurlExit ? `for argument in "$@"; do case "$argument" in */apply_migration) exit ${options.applyCurlExit} ;; esac; done` : ''}
exec ${JSON.stringify(executable)} "$@"
`, { mode: 0o755 });
  }
  writeFileSync(path.join(bin, 'sleep'), quickSleep, { mode: 0o755 });
  // The previous version is running when the update starts.
  writeFileSync(path.join(dir, 'pm2.state'), 'online');
  writeFileSync(path.join(bin, 'pm2'), `#!/bin/bash
printf '%s\\n' "$*" >> "$FIXTURE_DIR/pm2.log"
if [ -n "$SELLF_STARTUP_PROBE" ]; then echo leaked >> "$FIXTURE_DIR/leak"; fi
case "$1" in start|stop|restart) printf '%s %s\\n' "$1" "$([ -e "$FIXTURE_MAINTENANCE" ] && echo on || echo off)" >> "$FIXTURE_DIR/maintenance.log" ;; esac
[ "$1" != stop ] || [ ! -f "$FIXTURE_DIR/replacement" ] || cp "$FIXTURE_DIR/replacement" "$FIXTURE_MAINTENANCE"
[ "$1" != start ] || printf '%s\\n' "\${SELLF_MAINTENANCE_FILE:-}" >> "$FIXTURE_DIR/app-maintenance-file"
state="$FIXTURE_DIR/pm2.state"
case "$1" in
  start) head -1 "$FIXTURE_DIR/install/.next/standalone/admin-panel/server.js" | sed 's|^//||' | tr -d '\\n' >> "$FIXTURE_DIR/started"; echo online > "$state" ;;
  restart) echo ${options.pm2Restart?.state ?? 'online'} > "$state"; exit ${options.pm2Restart?.exit ?? 0} ;;
  stop) echo ${options.pm2Stop?.state ?? 'stopped'} > "$state"; exit ${options.pm2Stop?.exit ?? 0} ;;
  delete) echo none > "$state" ;;
  jlist)
    ${options.pm2JlistBroken ? "echo 'PM2 daemon not responding'; exit 0" : ''}
    s=$(cat "$state")
    if [ "$s" = none ]; then echo '[]'; else printf '[{"name":"sellf-fixture","pm2_env":{"status":"%s"}}]\\n' "$s"; fi ;;
esac
`, { mode: 0o755 });
  const helperBlocks = ['installed-version', 'failure-report'].map(name => {
    const from = source.indexOf(`# ${name}:start`);
    return source.slice(from, source.indexOf(`# ${name}:end`, from));
  }).join('\n');
  const start = source.indexOf('# ===== STEP 4b: MIGRATION PREFLIGHT =====');
  const end = source.indexOf('# ===== FIREWALL CHECK =====');
  if (start < 0 || end <= start) throw new Error('Missing upgrade blocks');
  writeFileSync(path.join(dir, 'harness.sh'), `#!/bin/bash
set -euo pipefail
umask 077
PROBE_HTTP_TIMEOUT=0.15
${pm2Health(address.port)}
INSTALL_DIR="$FIXTURE_DIR/install"
EXTRACT_DIR="$FIXTURE_DIR/release"
TMP_DIR="$FIXTURE_DIR/scratch"
LOG_FILE="$FIXTURE_DIR/upgrade.log"
PM2_BIN="$FIXTURE_DIR/bin/pm2"
PM2_NAME=sellf-fixture
TAG_NAME=v2026.11.0
log() { printf '%s\\n' "$*" >> "$LOG_FILE"; }
write_progress() { printf 'PROGRESS: %s\\n' "$1"; }
write_error() { printf 'ERROR: %s rollback=%s\\n' "$1" "\${2:-false}"; }
write_failure() { local r=false a; for a in "$@"; do [ "$a" != rollback ] || r=true; done; printf 'ERROR: %s rollback=%s code=%s\\n' "$2" "$r" "$1"; }
${helperBlocks}
${source.slice(start, end)}
`);
  try {
    const result = await execute('bash', [path.join(dir, 'harness.sh')], {
      env: { ...process.env, ...options.processEnv, PROBE_CASE: options.probe, SHOP_PORT: String(port), FIXTURE_DIR: dir, FIXTURE_MAINTENANCE: maintenanceFile, PATH: `${bin}:${systemPath}` },
    }).then(({ stdout }) => ({ code: 0, stdout })).catch((error: { code: number; stdout: string }) => ({ code: error.code, stdout: error.stdout }));
    const read = (name: string) => readFileSync(path.join(dir, name), 'utf8');
    const optional = (name: string) => existsSync(path.join(dir, name)) ? read(name) : '';
    return {
      ...result, dir, port, requests, read, pm2State: read('pm2.state').trim(),
      maintenanceSeen: optional('maintenance.log').trim().split('\n').filter(Boolean),
      maintenanceFile, maintenanceAfter: existsSync(maintenanceFile) ? readFileSync(maintenanceFile, 'utf8') : null,
      defaultMaintenanceExists: existsSync(path.join(install, 'MAINTENANCE')),
      appMaintenanceFiles: optional('app-maintenance-file').trim().split('\n').filter(Boolean), log: optional('upgrade.log'), started: optional('started'), pm2: optional('pm2.log'), statusReadsAfterApply, statusReads, apiKeys: [...apiKeys],
      installedMigrations: () => readdirSync(path.join(install, 'supabase/migrations')).sort(),
    };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('upgrade migration safety', () => {
  it.each([
    ['large SQL', `-- ${'x'.repeat(150000)}\nSELECT 'zażółć';\n\n`],
    ['release 11.1', readFileSync(path.resolve(__dirname, '../../../../supabase/migrations/20261118000000_release_2026_12_0.sql'), 'utf8')],
  ])('delivers %s from files with a checksum of exactly the SQL sent', async (_, sql) => {
    const result = await runUpgrade({ sql });
    expect(result.code).toBe(0);
    expect(result.requests).toHaveLength(1);
    const [request] = result.requests;
    expect(request.migration_version).toBe('20261110235900_fixture');
    expect(request.migration_sql).toContain(sql);
    expect(request.content_checksum).toBe(createHash('sha256').update(request.migration_sql).digest('hex'));
    expect(result.started).toBe('new-code');
  });

  it.each([
    { status: 400, body: '{"message":"missing relation","details":"full database error body"}' },
    { body: '{"success":false,"message":"SQL rejected","details":"full RPC error body"}' },
    { body: 'invalid JSON error body' },
    { payloadFailure: true },
  ])('restores old code without starting the failed release: %j', async options => {
    const result = await runUpgrade(options);
    expect(result.code).toBe(1);
    expect(result.started).toBe('old-code');
    expect(result.read('install/package.json')).toBe(JSON.stringify({ version: 'old-code' }));
    expect(result.read('install/version.txt')).toBe('old-code');
    expect(result.read('install/bun.lock')).toBe('old-code');
    expect(result.read('install/scripts/upgrade.sh')).toBe('old-code');
    expect(result.read('install/public/asset.txt')).toBe('old-code');
    expect(result.stdout).toContain('rollback=true');
    expect(result.stdout).not.toContain('PROGRESS: done');
    if (options.body) expect(result.log).not.toContain(options.body);
    expect(result.log).not.toContain('error body');
    if (options.payloadFailure) expect(result.requests).toHaveLength(0);
    if (options.body?.includes('"message"')) expect(result.stdout).toMatch(/ERROR: Database migration failed: (missing relation|SQL rejected)\./);
  });

  it('restores the same code and version metadata after a health-check failure', async () => {
    const result = await runUpgrade({ healthFailure: true });
    expect(result.code).toBe(1);
    expect(result.started).toBe('new-codeold-code');
    expect(result.read('install/version.txt')).toBe('old-code');
    expect(result.stdout).toContain('health check timeout');
    expect(result.stdout).toContain('rollback=true');
  });
});

it.each([
  { healthFailure: false, applyDrop: false },
  { healthFailure: true, applyDrop: false },
  { healthFailure: false, applyDrop: true },
])('keeps live configuration out of code backups: %j', async options => {
  const legacyEnv = randomUUID();
  const result = await runUpgrade({ ...options, legacyEnv });
  expect(result.started).toBe(options.applyDrop ? 'old-code' : options.healthFailure ? 'new-codeold-code' : 'new-code');
  const live = result.read('install/.env.local');
  expect.soft(live.includes('CRON_SECRET=')).toBe(true);
  expect.soft(result.read('install/.next/standalone/admin-panel/.env.local') === live).toBe(true);
  const files = readdirSync(path.join(result.dir, 'install/.backup'), { recursive: true });
  expect.soft(files.filter(file => path.basename(file) === '.env.local')).toEqual([]);
  expect(files).toContain('.env.local.bak');
  expect(result.read('install/.backup/.env.local.bak')).toBe(legacyEnv);
});

describe('upgrade migration set', () => {
  const stale = '20261110235901_release_2026_11_0_pricing';
  const releaseMigrations = {
    '20261110235900_release_2026_11_0_storefront_core': 'SELECT 1;',
    '20261110235901_release_2026_11_0_storefront_templates': 'SELECT 2;',
  };

  it('applies only the release files and removes files left by an earlier release', async () => {
    const result = await runUpgrade({
      migrations: releaseMigrations,
      installedMigrations: [stale, '20261110235800_left_over'],
    });
    expect(result.code).toBe(0);
    expect(result.requests.map(request => request.migration_version)).toEqual(['20261110235901_release_2026_11_0_storefront_templates']);
    expect(result.requests[0].migration_sql).toContain('SELECT 1;');
    expect(result.requests[0].migration_sql).toContain('SELECT 2;');
    expect(result.requests[0].migration_sql).toContain("VALUES ('20261110235900', 'release_2026_11_0_storefront_core')");
    expect(result.requests[0].migration_sql).not.toContain('left_over');
    expect(result.installedMigrations()).toEqual(Object.keys(releaseMigrations).map(name => `${name}.sql`));
    expect(result.started).toBe('new-code');
  });

  it('stops before the database and the running installation when a timestamp repeats', async () => {
    const result = await runUpgrade({
      migrations: { ...releaseMigrations, [stale]: 'SELECT 3;' },
      installedMigrations: ['20261110235800_left_over'],
    });
    expect(result.code).toBe(1);
    expect(result.requests).toHaveLength(0);
    expect(result.pm2).toBe('');
    expect(result.stdout).toContain('20261110235901');
    expect(result.stdout).toContain('Database untouched');
    expect(result.stdout).not.toContain('PROGRESS: backing_up');
    expect(result.installedMigrations()).toEqual(['20261110235800_left_over.sql']);
    expect(result.read('install/version.txt')).toBe('old-code');
  });

  it('stops before the database when the database records a release timestamp under another name', async () => {
    const result = await runUpgrade({
      migrations: releaseMigrations,
      statusBody: JSON.stringify([{ version: '20261110235900_release_2026_11_0_storefront_core' }, { version: stale }]),
    });
    expect(result.code).toBe(1);
    expect(result.requests).toHaveLength(0);
    expect(result.pm2).toBe('');
    expect(result.stdout).toContain(
      'ERROR: Migration 20261110235901 is recorded in the database as release_2026_11_0_pricing, '
      + 'but this release names it release_2026_11_0_storefront_templates. '
      + 'Database untouched; restore the database from the backup taken before the failed upgrade. Nothing was changed;',
    );
    expect(result.stdout).toContain('rollback=false code=migration_preflight');
    expect(result.read('install/version.txt')).toBe('old-code');
  });

  it('applies the eight 2026.11 migrations to a database at 2026.10.6', async () => {
    // Model the November archive and registry. Later releases also ship
    // backup helpers and cannot be represented by these migration files alone.
    const all = readdirSync(path.resolve(__dirname, '../../../../supabase/migrations'))
      .filter(name => name.endsWith('.sql') && name.slice(0, 14) <= '20261110235907')
      .map(name => name.slice(0, -4)).sort();
    const added = all.filter(name => name.startsWith('202611102359'));
    expect(added).toHaveLength(8);
    const result = await runUpgrade({
      migrations: Object.fromEntries(all.map(name => [name, 'SELECT 1;'])),
      statusBody: JSON.stringify(all.filter(name => !added.includes(name)).map(version => ({ version }))),
    });
    expect(result.code).toBe(0);
    expect(result.requests.map(request => request.migration_version)).toEqual([added[added.length - 1]]);
    for (const name of added.slice(0, -1)) {
      expect(result.requests[0].migration_sql).toContain(`VALUES ('${name.slice(0, 14)}', '${name.slice(15)}')`);
    }
    expect(result.requests[0].migration_sql.match(/^DO \$/gm)).toHaveLength(8);
  });
});

describe('upgrade migration status preflight', () => {
  it.each([
    { statusBody: '{"message":"invalid migration status"}' },
    { statusBody: '{}\n[]' },
    { statusBody: '' },
    { statusBody: 'null' },
    { statusBody: '[{"version":1}]' },
    { statusCode: 503, statusBody: 'unavailable' },
    { withoutJq: true },
  ])('stops before backup, PM2 and file changes when the registry cannot be checked: %j', async options => {
    const result = await runUpgrade(options);
    expect(result.code).toBe(1);
    expect(result.requests).toHaveLength(0);
    expect(result.pm2).toBe('');
    expect(result.stdout).not.toContain('PROGRESS: backing_up');
    expect(result.stdout).toContain('Database untouched');
    expect(result.stdout).toContain('rollback=false');
    expect(result.read('install/version.txt')).toBe('old-code');
    expect(existsSync(path.join(result.dir, 'install/.backup'))).toBe(false);
  });
});

describe('unknown migration outcome', () => {
  it('starts the new version when the response was lost but the registry shows every migration applied', async () => {
    const result = await runUpgrade({ applyDrop: true, statusAfterApply: 'all' });
    expect(result.code).toBe(0);
    expect(result.started).toBe('new-code');
    expect(result.stdout).toContain('PROGRESS: done');
    expect(result.stdout).not.toContain('rolled back');
    expect(result.log).toContain('registry shows all 1 migrations applied');
  });

  it('restores the previous code only after the registry confirms none was applied, read twice', async () => {
    const result = await runUpgrade({ applyDrop: true });
    expect(result.code).toBe(1);
    expect(result.started).toBe('old-code');
    expect(result.stdout).toContain('rolled back together');
    expect(result.log).toMatch(/registry shows none of the 1 migrations[\s\S]*registry shows none of the 1 migrations/);
  });

  it.each([
    ['unreadable', { code: 503, body: 'unavailable' }, 'could not be read'],
    ['partial', { code: 200, body: JSON.stringify([{ version: '20261110235900_release_2026_11_0_storefront_core' }]) }, 'shows 1 of 2'],
  ] as const)('leaves the application stopped when the registry is %s', async (_, statusAfterApply, registryText) => {
    const result = await runUpgrade({
      applyDrop: true, statusAfterApply,
      migrations: { '20261110235900_release_2026_11_0_storefront_core': 'SELECT 1;', '20261110235901_release_2026_11_0_storefront_templates': 'SELECT 2;' },
    });
    expect(result.code).toBe(1);
    expect(result.started).toBe('');
    expect(result.stdout).toContain('code=migration_state_unknown');
    expect(result.stdout).toContain(registryText);
    expect(result.stdout).toContain('The application was left stopped');
    expect(result.stdout).not.toContain('Nothing was changed');
    expect(result.stdout).not.toContain('as it was before the update');
    expect(result.stdout).toContain('rollback=false');
  });
});

describe('stopping the application before the swap', () => {
  function expectFilesAndDatabaseUnchanged(result: Awaited<ReturnType<typeof runUpgrade>>) {
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('rollback=false');
    expect(result.stdout).not.toContain('PROGRESS: installing');
    expect(result.requests).toHaveLength(0);
    expect(result.started).toBe('');
    for (const file of ['.next/standalone/admin-panel/server.js', 'version.txt', 'package.json', 'scripts/upgrade.sh']) {
      expect(result.read(`install/${file}`)).toContain('old-code');
    }
    expect(result.installedMigrations()).toEqual([]);
  }

  function expectUnchanged(result: Awaited<ReturnType<typeof runUpgrade>>) {
    expectFilesAndDatabaseUnchanged(result);
    expect(result.stdout).toMatch(/code=pm2_stop_failed$/m);
    expect(result.stdout).toContain('Nothing was changed; the shop is still running');
    expect(result.pm2State).toBe('online');
  }

  // PM2 does not confirm the old process is back: no promise that the shop runs.
  function expectUnconfirmed(result: Awaited<ReturnType<typeof runUpgrade>>) {
    expectFilesAndDatabaseUnchanged(result);
    expect(result.stdout).toContain('code=pm2_stop_failed_offline');
    expect(result.stdout).toContain('Files and the database were not changed');
    expect(result.stdout).toContain('PM2 does not confirm that the application is running');
    expect(result.stdout).toContain('pm2 start sellf-fixture');
    expect(result.stdout).not.toContain('still running');
    expect(result.stdout).not.toContain('Nothing was changed');
  }

  it('stops before replacing files when pm2 stop fails and the old process keeps running', async () => {
    const result = await runUpgrade({ pm2Stop: { exit: 1, state: 'online' } });
    expectUnchanged(result);
    expect(result.pm2).not.toContain('restart');
  });

  it('stops before replacing files when the process is still online after pm2 stop', async () => {
    expectUnchanged(await runUpgrade({ pm2Stop: { exit: 0, state: 'online' } }));
  });

  it('starts the old process again when pm2 stop fails after stopping it', async () => {
    const result = await runUpgrade({ pm2Stop: { exit: 1, state: 'stopped' } });
    expectUnchanged(result);
    expect(result.pm2).toContain('restart sellf-fixture');
  });

  it('says the application is not running when PM2 does not bring the old process back', async () => {
    const result = await runUpgrade({ pm2Stop: { exit: 1, state: 'stopped' }, pm2Restart: { exit: 1, state: 'stopped' } });
    expectUnconfirmed(result);
    expect(result.pm2).toContain('restart sellf-fixture');
    expect(result.pm2State).toBe('stopped');
  });

  it('stops before replacing files when PM2 cannot confirm the process state', async () => {
    expectUnconfirmed(await runUpgrade({ pm2JlistBroken: true, pm2Stop: { exit: 0, state: 'online' } }));
  });
});

describe('migration outcome after the request was sent', () => {
  const twoMigrations = {
    '20261110235900_release_2026_11_0_storefront_core': 'SELECT 1;',
    '20261110235901_release_2026_11_0_storefront_templates': 'SELECT 2;',
  };
  const gatewayError = JSON.stringify({ code: 'GW_AFTER_COMMIT', details: null, hint: null, message: 'upstream closed' });

  function expectUnknown(result: Awaited<ReturnType<typeof runUpgrade>>) {
    expect(result.code).toBe(1);
    expect(result.started).toBe('');
    expect(result.stdout).toContain('code=migration_state_unknown');
    expect(result.stdout).toContain('could not be read');
    expect(result.stdout).toContain('rollback=false');
    expect(result.stdout).not.toContain('as it was before the update');
    expect(result.stdout).not.toContain('rolled back together');
  }

  it.each([
    ['empty object', { code: 200, body: '{}' }],
    ['object', { code: 200, body: '{"versions":[]}' }],
    ['HTML page', { code: 200, body: '<html><body>Bad gateway</body></html>' }],
    ['empty body', { code: 200, body: '' }],
    ['success:false', { code: 200, body: '{"success":false,"message":"nope"}' }],
    ['gateway error with a database-like body', { code: 502, body: gatewayError }],
    ['entry without a version', { code: 200, body: '[{}]' }],
    ['numeric version', { code: 200, body: '[{"version":20261110235900}]' }],
    ['version that is not a timestamp', { code: 200, body: '[{"version":"latest"}]' }],
    ['two documents', { code: 200, body: '[]\n[]' }],
  ] as const)('a lost response with a malformed registry read (%s) is unknown and starts no code', async (_, statusAfterApply) => {
    expectUnknown(await runUpgrade({ applyDrop: true, statusAfterApply, migrations: twoMigrations }));
  });

  it.each([
    ['gateway error with a database-like body', { status: 502, body: gatewayError }],
    ['success:false', { status: 200, body: '{"success":false,"message":"reported failure"}' }],
    ['database error', { status: 400, body: JSON.stringify({ code: '42P01', details: null, hint: null, message: 'boom' }) }],
  ] as const)('after a sent request answered with %s', async (_, reply) => {
    expectUnknown(await runUpgrade({ ...reply, statusAfterApply: { code: 200, body: '{}' }, migrations: twoMigrations }));
    const applied = await runUpgrade({ ...reply, statusAfterApply: 'all', migrations: twoMigrations });
    expect(applied.code, applied.log).toBe(0);
    expect(applied.started).toBe('new-code');
    expect(applied.stdout).toContain('PROGRESS: done');
  });

  it.each([6, 7])('a request that was never sent (curl exit %i) restores the previous code without asking the registry', async exit => {
    const result = await runUpgrade({ applyCurlExit: exit });
    expect(result.code).toBe(1);
    expect(result.requests).toHaveLength(0);
    expect(result.statusReads).toBe(1);
    expect(result.started).toBe('old-code');
    expect(result.stdout).toContain(`curl exit ${exit}`);
    expect(result.stdout).toContain('rollback=true');
  });
});

it('reads quoted .env.local values the way dotenv does', async () => {
  const result = await runUpgrade({ quotedEnv: true });
  expect(result.code, result.log).toBe(0);
  expect(result.requests).toHaveLength(1);
  expect(result.apiKeys).toEqual(['fixture-key']);
  expect(result.started).toBe('new-code');
  expect(result.stdout).toContain('PROGRESS: done');
});

describe('maintenance mode during the update', () => {
  const marker = (reason: string, run = 'a'.repeat(32)) => `{"reason":"${reason}","started_at":"2026-11-17T10:00:00Z","run":"${run}"}\n`;

  it('the shop shows the maintenance page from before the stop until the new version is up, then the file is removed @J653', async () => {
    const result = await runUpgrade();
    expect(result.code).toBe(0);
    expect(result.maintenanceSeen).toEqual(['stop on', 'start on']);
    expect(result.maintenanceAfter).toBeNull();
    expect(result.log).toContain('Maintenance mode off');
  });

  it.each([
    ['a migration fails and the previous code is restored', { status: 500, body: '{"message":"Migration 20261110235900_fixture failed: boom"}', statusAfterApply: { code: 200, body: '[]' } }],
    ['the health check fails and the previous code is restored', { healthFailure: true }],
    ['PM2 cannot stop the old process (nothing changed)', { pm2Stop: { exit: 1, state: 'online' as const } }],
  ] as const)('removes the file when %s', async (_, options) => {
    const result = await runUpgrade(options);
    expect(result.code).toBe(1);
    expect(result.maintenanceSeen[0]).toBe('stop on');
    expect(result.maintenanceAfter).toBeNull();
  });

  it('keeps maintenance on, with the reason, when the migration result is unknown, and says how to end it', async () => {
    const result = await runUpgrade({
      applyDrop: true, statusAfterApply: { code: 503, body: 'unavailable' },
    });
    expect(result.stdout).toContain('code=migration_state_unknown');
    expect(result.started).toBe('');
    expect(JSON.parse(result.maintenanceAfter!)).toMatchObject({ reason: 'migration_state_unknown' });
    const file = path.join(result.dir, 'install/MAINTENANCE');
    expect(result.stdout).toContain(`Maintenance mode stays on (file ${file})`);
    expect(result.stdout).toContain(`rm ${file}`);
  });

  it('a successful rerun removes the marker an earlier update left on', async () => {
    const result = await runUpgrade({ maintenanceBefore: marker('migration_state_unknown') });
    expect(result.code).toBe(0);
    expect(result.maintenanceSeen).toEqual(['stop on', 'start on']);
    expect(result.maintenanceAfter).toBeNull();
  });

  it.each([
    ['PM2 cannot stop the old process', { pm2Stop: { exit: 1, state: 'online' as const } }],
    ['a migration fails and the previous code is restored', { status: 500, body: '{"message":"Migration 20261110235900_fixture failed: boom"}', statusAfterApply: { code: 200, body: '[]' } }],
    ['the health check fails', { healthFailure: true }],
  ] as const)('a failed rerun keeps the marker of the earlier unknown migration result when %s', async (_, options) => {
    const before = marker('migration_state_unknown');
    const result = await runUpgrade({ ...options, maintenanceBefore: before });
    expect(result.code).toBe(1);
    expect(result.maintenanceAfter).toBe(before);
  });

  it('leaves a file the operator created exactly as it was', async () => {
    const result = await runUpgrade({ maintenanceBefore: 'Planned break until 14:00' });
    expect(result.code).toBe(0);
    expect(result.maintenanceSeen).toEqual(['stop on', 'start on']);
    expect(result.maintenanceAfter).toBe('Planned break until 14:00');
    expect(result.log).toContain('created by the operator');
  });

  it('does not take over an operator JSON file that only looks like the updater file', async () => {
    const before = '{"reason":"upgrade","message":"Operator planned break"}';
    const result = await runUpgrade({ maintenanceBefore: before });
    expect(result.code).toBe(0);
    expect(result.maintenanceAfter).toBe(before);
  });

  it.each([
    ['the update succeeds', {}],
    ['the update fails', { healthFailure: true }],
    ['the migration result is unknown', { applyDrop: true, statusAfterApply: { code: 503, body: 'unavailable' } }],
  ] as const)('never deletes or overwrites a file the operator put in place during the update when %s', async (_, options) => {
    const result = await runUpgrade({ ...options, replaceMaintenanceOnStop: 'Operator: back at 15:00' });
    expect(result.maintenanceSeen[0]).toBe('stop on');
    expect(result.maintenanceAfter).toBe('Operator: back at 15:00');
  });

  describe('SELLF_MAINTENANCE_FILE', () => {
    it.each([
      ['an absolute path in .env.local', (dir: string) => ({ maintenancePath: path.join(dir, 'state/maintenance.flag'), envLocal: `SELLF_MAINTENANCE_FILE="${path.join(dir, 'state/maintenance.flag')}"\n` })],
      ['a path relative to the installation in .env.local', () => ({ maintenancePath: 'var/maintenance.flag', envLocal: 'SELLF_MAINTENANCE_FILE=var/maintenance.flag\n' })],
      ['the process environment, which wins over .env.local', (dir: string) => ({ maintenancePath: path.join(dir, 'env.flag'), envLocal: 'SELLF_MAINTENANCE_FILE=ignored.flag\n', processEnv: { SELLF_MAINTENANCE_FILE: path.join(dir, 'env.flag') } })],
    ])('the update and the started app use the same file from %s', async (_, configure) => {
      const scratch = mkdtempSync(path.join(tmpdir(), 'sellf-maintenance-path-'));
      directories.push(scratch);
      const result = await runUpgrade(configure(scratch));
      expect(result.code).toBe(0);
      expect(result.maintenanceSeen).toEqual(['stop on', 'start on']);
      expect(result.defaultMaintenanceExists).toBe(false);
      expect(result.maintenanceAfter).toBeNull();
      expect(result.appMaintenanceFiles.map(file => path.resolve(file))).toEqual([result.maintenanceFile]);
    });

    it('a path handed over by the panel launcher reaches every started version, also the restored one', async () => {
      // The launcher passes the running app's resolved path (route.ts, --setenv); .env.local says otherwise.
      const scratch = mkdtempSync(path.join(tmpdir(), 'sellf-maintenance-launcher-'));
      directories.push(scratch);
      const launched = path.join(scratch, 'pm2.flag');
      const result = await runUpgrade({ maintenancePath: launched, envLocal: 'SELLF_MAINTENANCE_FILE=dotenv.flag\n', processEnv: { SELLF_MAINTENANCE_FILE: launched }, healthFailure: true });
      expect(result.stdout).toContain('rollback=true');
      expect(result.maintenanceSeen).toContain('stop on');
      expect(result.appMaintenanceFiles.length).toBeGreaterThanOrEqual(2);
      expect(new Set(result.appMaintenanceFiles)).toEqual(new Set([launched]));
      expect(existsSync(path.join(result.dir, 'install/dotenv.flag'))).toBe(false);
    });

    it('the app resolves the .env.local value to the file the update manages', async () => {
      const result = await runUpgrade({ maintenancePath: 'var/maintenance.flag', envLocal: 'SELLF_MAINTENANCE_FILE=var/maintenance.flag\n' });
      const cwd = vi.spyOn(process, 'cwd').mockReturnValue(path.join(result.dir, 'install/.next/standalone/admin-panel'));
      vi.stubEnv('SELLF_MAINTENANCE_FILE', 'var/maintenance.flag');
      try {
        expect(getMaintenanceFilePath()).toBe(result.maintenanceFile);
      } finally {
        cwd.mockRestore();
        vi.unstubAllEnvs();
      }
    });

    it('keeps maintenance on in the configured file when the migration result is unknown', async () => {
      const result = await runUpgrade({
        maintenancePath: 'var/maintenance.flag', envLocal: 'SELLF_MAINTENANCE_FILE=var/maintenance.flag\n',
        applyDrop: true, statusAfterApply: { code: 503, body: 'unavailable' },
      });
      expect(result.stdout).toContain('code=migration_state_unknown');
      expect(JSON.parse(result.maintenanceAfter!)).toMatchObject({ reason: 'migration_state_unknown' });
      expect(result.defaultMaintenanceExists).toBe(false);
      expect(result.stdout).toContain(`rm ${result.maintenanceFile}`);
    });
  });
});

describe('trial startup', () => {
  it.each(['hang', 'crash', 'signal'] as const)('protects installed code on %s', async probe => {
    const run = await runUpgrade({ probe });
    expect(run.requests).toHaveLength(0);
    expect(run.maintenanceAfter).toBeNull();
    expect(existsSync(path.join(run.dir, 'leak'))).toBe(false);
    expect(run.pm2State).toBe('online');
    expect(run.log).toContain(probe === 'signal' ? 'Interrupted. Update cancelled.' : 'failed its trial start');
    if (probe !== 'signal') expect(run.stdout).toContain('startup_check_failed');
    expect(run.read('install/.next/standalone/admin-panel/server.js')).toBe('old-code');
    for (const file of ['public/asset.txt', 'version.txt', 'scripts/upgrade.sh', 'bun.lock']) {
      expect(run.read('install/' + file)).toBe('old-code');
    }
    const pid = Number(run.read('pid'));
    expect(() => process.kill(pid, 0)).toThrow();
    const trialPort = Number(run.read('probe-port'));
    expect(await freePort(trialPort)).toBe(trialPort);
    expect(await freePort(run.port)).toBe(run.port);
    if (probe === 'crash') expect(run.log).toContain('fixture crash');
  });

  it('can probe without a local dotenv file before the migration configuration check', async () => {
    const run = await runUpgrade({ probe: 'no-env' });
    expect(run.read('health')).toBe('/api/health');
    expect(existsSync(path.join(run.dir, 'install/.env.local'))).toBe(false);
    expect(run.requests).toHaveLength(0);
  });

  it('keeps the shop port closed during trial health', async () => {
    const run = await runUpgrade({ probe: 'isolated' });
    expect(run.code).toBe(0);
    expect(Number(run.read('probe-port'))).not.toBe(run.port);
    expect(run.read('shop-status')).toBe('ECONNREFUSED');
  });

  it('rejects a shop port occupied by the fixture API even if it returns 200', async () => {
    const run = await runUpgrade({ probe: 'occupied' });
    expect(run.requests).toHaveLength(0);
    expect(run.stdout).toContain('startup_check_failed');
    expect(run.read('health')).toBe('/api/health');
  });

  it.each(['512MB', '1M'])('allows PM2 memory setting %s', async memory => {
    const run = await runUpgrade({ envLocal: `SELLF_PM2_MAX_MEMORY=${memory}\n` });
    expect(run.code).toBe(0);
    expect(run.requests).toHaveLength(1);
    expect(run.pm2).toContain(`--max-memory-restart ${memory}`);
  });

  it('warns when PM2 cannot restore service', async () => {
    const run = await runUpgrade({ probe: 'crash', pm2Restart: { state: 'stopped' } });
    expect(run.stdout).toContain('does not confirm that the application is running');
    expect(run.stdout).not.toContain('shop is still running');
  });

  it('runs health before migrating and leaves installed links and normal PM2 environment', async () => {
    const run = await runUpgrade({ envLocal: 'SELLF_NODE_MAX_OLD_SPACE=512' });
    expect(run.read('install/.env.local')).toContain('SELLF_NODE_MAX_OLD_SPACE=512\n');
    expect(run.stdout).toMatch(/startup_check[\s\S]*migrating/);
    expect(run.read('health')).toBe('/api/health');
    expect(run.requests).toHaveLength(1);
    expect(existsSync(path.join(run.dir, 'leak'))).toBe(false);
    for (const file of ['public', '.next/static']) {
      expect(readlinkSync(path.join(run.dir, 'install/.next/standalone/admin-panel', file))).toBe(path.join(run.dir, 'install', file));
    }
  });
});
