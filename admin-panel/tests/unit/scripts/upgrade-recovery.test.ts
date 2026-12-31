import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { it, type TestContext } from 'vitest';
import { pair } from './fixtures/database-return';

const source = readFileSync(process.env.UPGRADE_SCRIPT_UNDER_TEST || 'scripts/upgrade.sh', 'utf8');
const block = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
const server = '.next/standalone/server.js';
const files = [server, 'public/asset', 'package.json', 'bun.lock', 'supabase/release', 'version.txt', 'scripts/upgrade.sh'];
// Where a run is cut. The first list cuts an update, the second a database return.
const updatePoints = ['linked', 'export', 'stopped', 'swap', 'copying', 'renaming', 'swapped', 'sending', 'committed', 'deleted', 'healthy'];
const returnPoints = ['linked', 'export', 'stopped', 'returning', 'returned', 'rollback', 'copying', 'renaming', 'version', 'restoredHealthy'];
const points = [...updatePoints.map(at => ({ at, manual: false })), ...returnPoints.map(at => ({ at, manual: true }))];
const cases = points.flatMap(point => ['success', 'failedStart', 'rejectedMigration', 'restore'].map(retry => ({ ...point, retry })));
for (const retry of ['failedStop', 'failedTrial', 'failedExport', 'missingServer', 'failedEnv']) {
  cases.push({ at: 'swapped', manual: false, retry });
}
for (const manual of [false, true]) for (const retry of ['success', 'restore']) {
  if (!manual || retry === 'success') cases.push({ at: 'unmarked', manual, retry });
}
const interrupts = ['TERM', 'HUP'].flatMap(how => points.map(point => ({ ...point, how })));

// Run the release's stage 2, substituting only the external services and disposable trial.
// State lives outside the shell, so SIGKILL leaves exactly the files the next run sees.
const harness = `
set -euo pipefail
INSTALL_DIR=$PWD/install EXTRACT_DIR=$PWD/release TMP_DIR=$PWD/tmp-$$
LOG_FILE=$PWD/log PROGRESS_FILE=$PWD/progress TAG_NAME=v${pair.to}
PM2_BIN=pm2 PM2_NAME=custom NODE_BIN=true HEALTH_WAIT_SECONDS=0 MIGRATION_RECHECK_SECONDS=0
root=$PWD
mkdir -p "$TMP_DIR"
if [ "$MODE" = restore ]; then MANUAL_RETURN=true; fi
if [ ! -f state ]; then PM2_NAME=sellf; fi
${block('# ===== HELPERS =====', '# Stage 2 is this same script')}
${block('  EXTRACT_DIR="$INSTALL_DIR"', '  trap ')}
[ "$MODE" = restore ] || EXTRACT_DIR=$PWD/release
${block('# app-start:start', '# app-start:end')}
${block('# database-backup:start', '# database-backup:end')}
# RPCs run inside command substitution. Stop the subshell too, before it can commit.
cut_at() {
  [ "$AT" = "$1" ] && [ ! -e "$root/cut" ] || return 0
  touch "$root/cut"
  case "$HOW" in
    KILL) kill -KILL $$; exit 137 ;;
    TERM) kill -TERM $$ ;;
    HUP) kill -HUP 0 ;; # the whole group, as a closed terminal does
    FAIL) return 1 ;;
  esac
}
ln() {
  if [ "\${!#}" = "$SWAP_FILE" ] && [ "$MODE" = success ] && [ -z "$AT" ] && [ "$(cat "$root/state")" = stopped ]; then return 1; fi
  command ln "$@" || return 1
  if [ "\${!#}" = "$SWAP_FILE" ]; then cut_at linked; fi
}
cp() {
  local cut
  case "$*" in
    *"$EXTRACT_DIR/.next "*) cut=swap ;;
    *"$BACKUP_DIR/.next "*) cut=rollback ;;
    *"$BACKUP_DIR/version.txt"*) cut=version ;;
    *"/supabase $INSTALL_DIR/"*) cut=copying ;;
    *) command cp "$@"; return $? ;; # a bare return in the EXIT trap repeats the status from before it
  esac
  command cp "$@" || return 1
  if [ $cut != copying ] || [ "$AT" != copying ] || [ -e "$root/cut" ]; then cut_at $cut; return $?; fi
  # Half of supabase/: the files a database return needs are not there yet.
  find "$INSTALL_DIR/".*supabase.next "$INSTALL_DIR/supabase.next" "$INSTALL_DIR/supabase" -name catalog.sql -newer "$root/started" -delete 2>/dev/null || true
  cut_at copying
}
mv() {
  if [[ "$*" == *"supabase.next $INSTALL_DIR/supabase" ]]; then cut_at renaming || return 1; fi
  command mv "$@"
}
rm() {
  if [ "\${!#}" = "$SWAP_FILE" ]; then cut_at unmarking || return 1; fi
  command rm "$@" || return 1
  if [ "\${!#}" = "$SWAP_FILE" ]; then cut_at unmarked; fi
}
pm2() {
  local state="$root/state"
  case "$1" in
    jlist)
      if [ -f "$state" ]; then
        printf '[{"name":"custom","pm2_env":{"status":"%s"}}]' "$(cat "$state")"
      else echo '[]'; fi ;;
    start) [ "$4" = custom ] && [ ! -f "$state" ] || return 1; launch ;;
    restart) [ "$2" = custom ] && [ -f "$state" ] || return 1; launch ;;
    stop) [ "$2" = custom ] && [ -f "$state" ] && [ "$MODE" != failedStop ] || return 1
      echo stopped > "$state"; cut_at stopped ;;
    delete) [ "$2" = custom ] && [ -f "$state" ] || return 1; rm -f "$state"; cut_at deleted ;;
  esac
}
launch() {
  cat "$INSTALL_DIR/${server}" > "$root/live" || return 1
  if [ "$(cat "$root/live")" = "$RETURN_TO" ] && [ "$(cat "$root/db")" != "$RETURN_TO" ]; then touch "$root/mismatch"; fi
  echo online > "$root/state"
}
curl() {
  [ "$(cat "$root/state")" = online ] || return 1
  if [ "$MODE" = failedStart ] && [ "$(cat "$root/live")" = "$RETURN_TO" ]; then return 1; fi
  cat "$root/live" > "$root/answered"
}
sleep() { :; }
read_env_value() { :; }
load_pm2_environment() { [ "$MODE" != failedEnv ]; }
database_at() { [ "$(cat "$root/db")" = "$1" ]; }
# The export leaves its limit on apply_migration until the migration commits, and, cut short, its endpoint.
database_backup() {
  [ "$MODE" != failedExport ] || return 1
  touch "$root/residue"; cut_at export; DB_FILE=copy
}
with_return_point() { :; }
export_rpc() { migration_rpc "$@"; }
migration_rpc() {
  case "$1" in
    get_migration_status)
      if [ -e "$root/lost" ] && [ "$MODE" = lostReturn ]; then echo unavailable; return 0; fi
      if database_at "$RETURN_FROM"; then echo '[{"version":"${pair.fromVersion}"}]'
      else echo '[{"version":"${pair.fromVersion}"},{"version":"${pair.toVersion}"}]'; fi ;;
    apply_migration)
      if [[ "$2" == *check.json ]]; then
        # The catalog of 12.7 matches only without what the export left.
        database_at "$RETURN_FROM" || { echo '{"code":"P0001","message":"Release mismatch"}'; return 0; }
        if [ -e "$root/residue" ] && ! { grep -q 'reset statement_timeout' "\${2#@}" && grep -q "stage='manual'.*clean export" "\${2#@}"; }; then
          echo '{"code":"P0001","message":"Release mismatch"}'; return 0
        fi
        echo '{"code":"PT200","message":"Release matches"}'; return 0
      fi
      cut_at sending
      if [ "$MODE" = missingServer ]; then rm "$INSTALL_DIR/${server}"; fi
      if [ "$MODE" = rejectedMigration ]; then echo '{"success":false}'; return 0; fi
      echo "$RETURN_TO" > "$root/db"; command rm -f "$root/residue"; cut_at committed; echo '{"success":true}' ;;
    sellf_return)
      if [[ "$2" == *'"preview":true'* ]]; then echo '{"orders":0,"accounts":0,"tables":[],"shop_version":"a"}'
      elif [ "$MODE" = lostReturn ]; then
        touch "$root/lost"; echo '0 502' > "$TMP_DIR/migration-response.status"; echo null > "$TMP_DIR/migration-response.json"; return 1
      else echo "$RETURN_FROM" > "$root/db"; command rm -f "$root/residue"; cut_at returning; echo '{"restored":true}'; fi ;;
  esac
}
${block('REGISTRY_IS_VALID=', '\n')}
APPLIED_STATE=ok APPLIED=$(migration_rpc get_migration_status '{}')
[ "$MODE" != unconfigured ] || APPLIED_STATE=unconfigured
RELEASE_MIGRATIONS=$RETURN_TO_MIGRATION
touch "$root/started"; command sleep 0.01
${block('DB_SQL="$EXTRACT_DIR/supabase/upgrade"', '# firewall-check:start')
  .replace('if [ "$HEALTH_OK" = "true" ]; then', 'if [ "$HEALTH_OK" = "true" ]; then cut_at healthy')
  .replace('log "Previous code restored.', 'cut_at restoredHealthy; log "Previous code restored.')
  .replace('trial_start || probe_failed', '[ "$MODE" != failedTrial ] || probe_failed')
  .replace('log "Starting PM2 process..."', 'log "Starting PM2 process..."; cut_at prestart')
  .replace('log "Files swapped"', 'log "Files swapped"; cut_at swapped')
  .replace('log "$DB_MESSAGE"', 'log "$DB_MESSAGE"; cut_at returned')}
`;

type Run = { status: number | null; signal: string | null; stderr: string };
function shop({ onTestFinished }: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sellf-recovery-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const has = (file: string) => existsSync(join(dir, file));
  const read = (file: string) => has(file) ? readFileSync(join(dir, file), 'utf8').trim() : '';
  const write = (file: string, value: string | Buffer) => writeFileSync(join(dir, file), value);
  const versions = (folder: string) => [...new Set(files.map(file => read(`${folder}/${file}`)))];
  const run = (mode: string, at = '', how = 'KILL', answer = 'RESTORE') => new Promise<Run>(resolve => {
    rmSync(join(dir, 'cut'), { force: true });
    const child = spawn('bash', ['stage'], { cwd: dir, detached: true, env: { ...process.env, MODE: mode, AT: at, HOW: how } });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdout.resume();
    child.on('close', (status, signal) => resolve({ status, signal, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(answer + '\n');
  });
  write('stage', harness);
  write('state', 'online');
  write('live', pair.from);
  write('db', pair.from);
  for (const folder of ['install', 'release']) {
    for (const sub of ['.next/standalone', 'public', 'scripts', 'supabase/migrations', 'supabase/upgrade']) {
      mkdirSync(join(dir, folder, sub), { recursive: true });
    }
    for (const file of files) write(`${folder}/${file}`, folder === 'install' ? pair.from : pair.to);
    write(`${folder}/supabase/upgrade/copy.sql`, '-- clean export');
    write(`${folder}/supabase/upgrade/catalog.sql`, '-- catalog');
    write(`${folder}/supabase/upgrade/${pair.fromVersion}.gz`, gzipSync('[]\n'));
  }
  write(`release/supabase/migrations/${pair.toMigration}.sql`, 'select 1;');
  return { dir, has, read, write, versions, run };
}
/** One complete release answers on its own database; nothing of the change is left. */
function expectSettled({ expect }: TestContext, { has, read, versions }: ReturnType<typeof shop>, version: string, detail = '') {
  expect.soft(versions('install'), detail).toEqual([version]);
  expect.soft(read('live'), detail).toBe(version);
  expect.soft(has('mismatch')).toBe(false);
  expect.soft(has('install/.sellf-swap')).toBe(false);
  expect.soft(read('state'), detail).toBe('online');
}

it.concurrent.for(cases)('recovers after SIGKILL at $at (return: $manual) with $retry', async ({ at, manual, retry }, test) => {
  const s = shop(test), { expect } = test;
  const { has, read, write, versions, run } = s;
  const all = [...updatePoints, ...returnPoints];
  const seller = (all.indexOf(at) % 2 === 0) === ['success', 'rejectedMigration'].includes(retry);
  if (seller) write('install/MAINTENANCE', 'seller');
  if (manual) expect(await run('success')).toMatchObject({ status: 0 });
  const killed = await run(manual ? 'restore' : 'success', at);
  expect(killed.signal, killed.stderr).toBe('SIGKILL');
  expect(versions('install/.backup')).toEqual([pair.from]);
  expect.soft(has('install/.sellf-swap')).toBe(at !== 'unmarked');
  if (manual && at !== 'unmarked') expect.soft(read('install/scripts/upgrade.sh')).toBe(pair.to);
  const applied = manual ? ['linked', 'export', 'stopped'].includes(at) : ['committed', 'deleted', 'healthy', 'unmarked'].includes(at);
  expect(read('db')).toBe(applied ? pair.to : pair.from);
  // The 12.7 runner does not know this return. The seller repeats the update there.
  const runner = read('install/scripts/upgrade.sh');
  let result = await run(retry === 'restore' && runner === pair.from ? 'success' : retry);
  const detail = result.stderr + read('log');
  if (retry === 'failedEnv') {
    // Neither release can start, so the files stay uncertain and only the maintenance page may show.
    expect(result.status).toBe(1);
    expect(read('progress')).toContain('PM2 environment');
    expect(has('install/.sellf-swap')).toBe(true);
    expect.soft(has('install/MAINTENANCE')).toBe(true);
    result = await run('success');
  }
  const updated = ['success', 'failedEnv'].includes(retry) || (retry === 'rejectedMigration' && applied) || (retry === 'restore' && runner === pair.from);
  expect.soft(result.status, detail).toBe(updated || retry === 'restore' ? 0 : 1);
  if (applied && retry === 'failedStart') expect.soft(read('progress')).toContain('running ' + pair.from);
  if (retry === 'missingServer') expect(read('progress')).toContain('server.js not found');
  if (at !== 'unmarked') expect.soft(versions('install/.backup')).toEqual([pair.from]);
  expectSettled(test, s, updated ? pair.to : pair.from, detail);
  expect.soft(read('db')).toBe(updated || (applied && retry !== 'restore') ? pair.to : pair.from);
  expect.soft(read('install/MAINTENANCE')).toBe(seller ? 'seller' : '');
  expect(read('answered'), detail).toBe(read('live'));
});

it.concurrent.for(interrupts)('SIG$how at $at (return: $manual) ends the change by itself', async ({ how, at, manual }, test) => {
  const s = shop(test), { expect } = test;
  if (manual) expect(await s.run('success')).toMatchObject({ status: 0 });
  const result = await s.run(manual ? 'restore' : 'success', at, how);
  const detail = result.stderr + s.read('log');
  // Once the database request is on its way the run goes on to its end.
  const finished = !(manual ? ['linked', 'export', 'stopped'] : updatePoints.slice(0, updatePoints.indexOf('sending'))).includes(at);
  const version = finished === manual ? pair.from : pair.to;
  expect.soft(result, detail).toMatchObject({ status: finished ? 0 : 1, signal: null });
  if (!finished) expect.soft(s.read('progress')).toMatch(/"step":"failed".*Interrupted\./);
  expectSettled(test, s, version, detail);
  expect.soft(s.read('db')).toBe(version);
  expect.soft(s.has('install/MAINTENANCE')).toBe(false);
  // The next failed attempt keeps what the seller changed in the working shop.
  s.write('install/public/asset', 'changed by hand');
  expect((await s.run('failedTrial')).status).toBe(1);
  expect(s.read('install/public/asset')).toBe('changed by hand');
  expect(s.read('live')).toBe(version);
});

it.concurrent.for([['swap', false], ['copying', false], ['renaming', false], ['rollback', true], ['copying', true], ['renaming', true]] as const)(
  'a file error at %s (return: %s) leaves a working shop or a finishable return', async ([at, manual], test) => {
    const s = shop(test), { expect } = test;
    if (manual) expect(await s.run('success')).toMatchObject({ status: 0 });
    const result = await s.run(manual ? 'restore' : 'success', at, 'FAIL');
    expect(result.status).toBe(1);
    if (manual) {
      expect.soft(s.has('install/.sellf-swap') && s.has('install/MAINTENANCE')).toBe(true);
      expect.soft(await s.run('restore')).toMatchObject({ status: 0 });
    } else expect.soft(s.read('progress')).toContain('"step":"failed"');
    expectSettled(test, s, pair.from, result.stderr + s.read('log'));
    expect(s.has('install/MAINTENANCE')).toBe(false);
  });

it.concurrent.for([false, true])('a failed command after the migration returns the database first (result unknown: %s)', async (unknown, test) => {
  const s = shop(test), { expect } = test;
  const result = await s.run(unknown ? 'lostReturn' : 'success', 'prestart', 'FAIL');
  expect(result.status).toBe(1);
  expect(s.read('progress')).not.toContain('Nothing was changed');
  if (unknown) {
    expect(s.read('progress')).toContain('migration_state_unknown');
    expect(s.read('state')).toBe('stopped');
    expect(s.read('install/MAINTENANCE')).toContain('migration_state_unknown');
    expect(s.has('install/.sellf-swap')).toBe(true);
    expect(await s.run('restore')).toMatchObject({ status: 0 });
  } else expect(s.read('progress')).toMatch(/Rolled back to previous version\. Database restored\./);
  expectSettled(test, s, pair.from, result.stderr + s.read('log'));
  expect(s.read('db')).toBe(pair.from);
  expect(s.has('install/MAINTENANCE')).toBe(false);
});

it.concurrent('brings the shop back when the settings cannot be saved or name no database', async test => {
  const { expect } = test;
  for (const mode of ['success', 'unconfigured']) {
    const s = shop(test);
    s.write('install/.env.local', 'PORT=3333\n');
    if (mode === 'success') chmodSync(join(s.dir, 'install/.env.local'), 0o400);
    expect((await s.run(mode)).status).toBe(1);
    expect(s.read('progress')).toContain('"step":"failed"');
    expectSettled(test, s, pair.from);
  }
});

it.concurrent('restores the code when the database is already back and no marker is left', async test => {
  const s = shop(test), { expect } = test;
  await s.run('success');
  await s.run('restore', 'returned');
  for (const file of ['.sellf-swap', 'MAINTENANCE']) rmSync(join(s.dir, 'install', file));
  expect(await s.run('restore')).toMatchObject({ status: 0 });
  expectSettled(test, s, pair.from);
});

it.concurrent('tells the seller that the shop is stopped when a repeated return is declined', async test => {
  const s = shop(test), { expect } = test;
  await s.run('success');
  await s.run('restore', 'stopped');
  const declined = await s.run('restore', '', '', 'no');
  expect(declined.status).toBe(1);
  expect(declined.stderr).toMatch(/shop is stopped.*type RESTORE, or run the update/);
  expect(await s.run('restore')).toMatchObject({ status: 0 });
  expectSettled(test, s, pair.from);
});

it.concurrent('finishes a return whose result cannot be logged', async test => {
  const s = shop(test), { expect } = test;
  await s.run('success');
  const result = await s.run('restore', 'returned', 'FAIL');
  expect(result, result.stderr + s.read('log')).toMatchObject({ status: 0 });
  expectSettled(test, s, pair.from);
  expect(s.read('db')).toBe(pair.from);
});

it.concurrent('keeps the maintenance page while the marker of the change cannot be removed', async test => {
  const s = shop(test), { expect } = test;
  expect((await s.run('rejectedMigration', 'unmarking', 'FAIL')).status).toBe(1);
  expect(s.has('install/.sellf-swap')).toBe(true);
  expect(s.has('install/MAINTENANCE')).toBe(true);
  expect(await s.run('success')).toMatchObject({ status: 0 });
  expectSettled(test, s, pair.to);
  expect(s.has('install/MAINTENANCE')).toBe(false);
});

it.concurrent('a return whose marker cannot be removed keeps the command that finishes it', async test => {
  const s = shop(test), { expect } = test;
  await s.run('success');
  const result = await s.run('restore', 'unmarking', 'FAIL');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('run the command again');
  expect(s.has('install/.sellf-swap') && s.has('install/MAINTENANCE')).toBe(true);
  expect(s.read('install/scripts/upgrade.sh')).toBe(pair.to);
  expect(await s.run('restore')).toMatchObject({ status: 0 });
  expectSettled(test, s, pair.from);
  expect(s.has('install/MAINTENANCE')).toBe(false);
  // The return is over: repeating it is refused, so files added since stay.
  s.write('install/public/logo', 'mine');
  await s.run('restore');
  expect(s.read('install/public/logo')).toBe('mine');
  expect(s.has('install/scripts/upgrade.sh.current')).toBe(false);
});

it.concurrent('leaves the folders the seller keeps next to supabase/', async test => {
  const s = shop(test), { expect } = test;
  for (const folder of ['supabase.old', 'supabase.next']) {
    mkdirSync(join(s.dir, 'install', folder));
    s.write(`install/${folder}/mine`, 'kept');
  }
  expect(await s.run('success')).toMatchObject({ status: 0 });
  expect(await s.run('restore')).toMatchObject({ status: 0 });
  expectSettled(test, s, pair.from);
  for (const folder of ['supabase.old', 'supabase.next']) expect(s.read(`install/${folder}/mine`)).toBe('kept');
});
