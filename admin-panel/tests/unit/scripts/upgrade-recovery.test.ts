import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { pair } from './fixtures/database-return';

const source = readFileSync(process.env.UPGRADE_SCRIPT_UNDER_TEST || 'scripts/upgrade.sh', 'utf8');
const block = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
const server = '.next/standalone/server.js';
const files = [server, 'public/asset', 'package.json', 'bun.lock', 'supabase/release', 'version.txt', 'scripts/upgrade.sh'];
const points = ['linked', 'stopped', 'swap', 'swapped', 'sending', 'committed', 'returning', 'returned',
  'rollback', 'version', 'restoredHealthy', 'deleted', 'healthy'];
const cases = points.flatMap(at => ['success', 'failedStart', 'rejectedMigration', 'restore'].map(retry => ({ at, retry })));
for (const retry of ['failedStop', 'failedTrial', 'failedExport', 'missingServer', 'failedEnv']) {
  cases.push({ at: 'swapped', retry });
}

// Run the release's stage 2, substituting only the external services and disposable trial.
// State lives outside the shell, so SIGKILL leaves exactly the files the next run sees.
const harness = `
set -euo pipefail
INSTALL_DIR=$PWD/install EXTRACT_DIR=$PWD/release TMP_DIR=$PWD/tmp-$$
LOG_FILE=$PWD/log PROGRESS_FILE=$PWD/progress TAG_NAME=v${pair.to}
PM2_BIN=pm2 PM2_NAME=custom NODE_BIN=true HEALTH_WAIT_SECONDS=0 MIGRATION_RECHECK_SECONDS=0
root=$PWD
mkdir -p "$TMP_DIR"
if [ "$MODE" = restore ]; then MANUAL_RETURN=true; EXTRACT_DIR=$INSTALL_DIR; fi
if [ ! -f state ]; then PM2_NAME=sellf; fi
${block('# ===== HELPERS =====', '# Stage 2 is this same script')}
${block('# app-start:start', '# app-start:end')}
${block('# database-backup:start', '# database-backup:end')}
# RPCs run inside command substitution. Stop the subshell too, before it can commit.
cut_at() { if [ "$AT" = "$1" ]; then kill -KILL $$; exit 137; fi; }
ln() {
  if [ "\${!#}" = "$SWAP_FILE" ] && [ "$MODE" = success ] && [ -z "$AT" ] && [ "$(cat "$root/state")" = stopped ]; then return 1; fi
  command ln "$@" || return 1
  if [ "\${!#}" = "$SWAP_FILE" ]; then cut_at linked; fi
}
cp() {
  command cp "$@" || return 1
  case "$*" in
    *"$EXTRACT_DIR/.next "*) cut_at swap ;;
    *"$BACKUP_DIR/.next "*) cut_at rollback ;;
    *"$BACKUP_DIR/version.txt"*) cut_at version ;;
  esac
}
pm2() {
  local state="$root/state"
  case "$1" in
    jlist)
      if [ -f "$state" ]; then
        printf '[{"name":"custom","pm2_env":{"status":"%s"}}]' "$(cat "$state")"
      else echo '[]'; fi ;;
    start) [ "$4" = custom ] || return 1; launch ;;
    restart) [ "$2" = custom ] && [ -f "$state" ] || return 1; launch ;;
    stop) [ "$2" = custom ] && [ -f "$state" ] && [ "$MODE" != failedStop ] || return 1
      echo stopped > "$state"; cut_at stopped ;;
    delete) [ "$2" = custom ] || return 1; rm -f "$state"; cut_at deleted ;;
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
load_pm2_environment() {
  if [ "$MODE" = failedEnv ] && [ ! -e "$root/env-failed" ]; then
    [ -f "$root/state" ] || touch "$root/mismatch"
    touch "$root/env-failed"; return 1
  fi
}
database_backup() { [ "$MODE" != failedExport ] || return 1; DB_FILE=copy; }
database_returned() { [ "$(cat "$root/db")" = "$RETURN_FROM" ]; }
with_return_point() { :; }
migration_rpc() {
  case "$1" in
    get_migration_status)
      if database_returned; then echo '[{"version":"${pair.fromVersion}"}]'
      else echo '[{"version":"${pair.fromVersion}"},{"version":"${pair.toVersion}"}]'; fi ;;
    apply_migration)
      cut_at sending
      if [ "$MODE" = missingServer ]; then rm "$INSTALL_DIR/${server}"; fi
      if [ "$MODE" = rejectedMigration ]; then echo '{"success":false}'; return; fi
      echo "$RETURN_TO" > "$root/db"; cut_at committed; echo '{"success":true}' ;;
    sellf_return)
      if [[ "$2" == *'"preview":true'* ]]; then echo '{"orders":0,"accounts":0,"tables":[],"shop_version":"a"}'
      else echo "$RETURN_FROM" > "$root/db"; cut_at returning; echo '{"restored":true}'; fi ;;
  esac
}
${block('REGISTRY_IS_VALID=', '\n')}
APPLIED_STATE=ok APPLIED=$(migration_rpc get_migration_status '{}')
RELEASE_MIGRATIONS=$RETURN_TO_MIGRATION
${block('DB_SQL="$EXTRACT_DIR/supabase/upgrade"', '# firewall-check:start')
  .replace('if [ "$HEALTH_OK" = "true" ]; then', 'if [ "$HEALTH_OK" = "true" ]; then cut_at healthy')
  .replace('log "Previous code restored.', 'cut_at restoredHealthy; log "Previous code restored.')
  .replace('trial_start || probe_failed', '[ "$MODE" != failedTrial ] || probe_failed')
  .replace('log "Files swapped"', 'log "Files swapped"; cut_at swapped')
  .replace('log "$DB_MESSAGE"', 'log "$DB_MESSAGE"; cut_at returned')}
`;

it.each(cases)('recovers after SIGKILL at $at with $retry', ({ at, retry }) => {
  const dir = mkdtempSync(join(tmpdir(), 'sellf-recovery-'));
  const read = (file: string) => readFileSync(join(dir, file), 'utf8').trim();
  const write = (file: string, value: string) => writeFileSync(join(dir, file), value);
  const versions = (folder: string) => [...new Set(files.map(file => read(`${folder}/${file}`)))];
  const run = (mode: string, point = '') => spawnSync('bash', ['stage'], {
    cwd: dir, input: 'RESTORE\n', encoding: 'utf8', env: { ...process.env, MODE: mode, AT: point },
  });
  try {
    write('stage', harness);
    write('state', 'online');
    write('live', pair.from);
    write('db', pair.from);
    for (const folder of ['install', 'release']) {
      for (const sub of ['.next/standalone', 'public', 'scripts', 'supabase/migrations', 'supabase/upgrade']) {
        mkdirSync(join(dir, folder, sub), { recursive: true });
      }
      for (const file of files) write(`${folder}/${file}`, folder === 'install' ? pair.from : pair.to);
    }
    write(`release/supabase/migrations/${pair.toMigration}.sql`, 'select 1;');
    write(`release/supabase/upgrade/${pair.fromVersion}.gz`, '');
    const seller = (points.indexOf(at) % 2 === 0) === ['success', 'rejectedMigration'].includes(retry);
    if (seller) write('install/MAINTENANCE', 'seller');
    const manual = ['returning', 'returned', 'rollback', 'version', 'restoredHealthy'].includes(at);
    if (manual) {
      const first = run('success');
      expect(first.status, first.stderr).toBe(0);
    }
    const killed = run(manual ? 'restore' : 'success', at);
    expect(killed.signal, killed.stderr).toBe('SIGKILL');
    expect(versions('install/.backup')).toEqual([pair.from]);
    expect.soft(existsSync(join(dir, 'install/.sellf-swap'))).toBe(true);
    rmSync(join(dir, 'answered'), { force: true });
    if (manual) expect.soft(read('install/scripts/upgrade.sh')).toBe(pair.to);
    const applied = ['committed', 'deleted', 'healthy'].includes(at);
    expect(read('db')).toBe(applied ? pair.to : pair.from);
    const result = run(retry);
    const detail = result.stderr + read('log');
    const updated = retry === 'success' || (retry === 'rejectedMigration' && applied);
    expect.soft(result.status, detail).toBe(updated || retry === 'restore' ? 0 : 1);
    if (applied && retry === 'failedStart') expect.soft(read('progress')).toContain('running ' + pair.from);
    if (retry === 'missingServer') expect(read('progress')).toContain('server.js not found');
    if (retry === 'failedEnv') expect(read('progress')).toContain('PM2 environment');
    expect.soft(versions('install/.backup')).toEqual([pair.from]);
    expect.soft(versions('install'), detail).toEqual([updated ? pair.to : pair.from]);
    expect.soft(read('live')).toBe(read('install/version.txt'));
    expect.soft(read('db')).toBe(updated || (applied && retry !== 'restore') ? pair.to : pair.from);
    expect.soft(existsSync(join(dir, 'mismatch'))).toBe(false);
    expect.soft(existsSync(join(dir, 'install/.sellf-swap'))).toBe(false);
    expect.soft(seller ? read('install/MAINTENANCE') : existsSync(join(dir, 'install/MAINTENANCE'))).toBe(seller ? 'seller' : false);
    expect(read('answered'), detail).toBe(read('live'));
    expect(read('state'), detail).toBe('online');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
