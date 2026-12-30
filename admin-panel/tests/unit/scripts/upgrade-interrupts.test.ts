import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const source = readFileSync('scripts/upgrade.sh', 'utf8');
const rpc = source.match(/^migration_rpc\(\) \{[\s\S]*?^\}/m)![0];
const backup = source.split('# database-backup:start')[1].split('# database-backup:end')[0];
const run = (script: string) => execFileSync('bash', ['-c', `set -euo pipefail
  TMP_DIR=$(mktemp -d); trap 'rm -rf "$TMP_DIR"' EXIT
  LOG_FILE=$TMP_DIR/log SERVICE_KEY=fixture SUPABASE_URL=http://127.0.0.1
  log() { :; }
  ${rpc}
  ${backup}
  ${script}`], { encoding: 'utf8' }).trim();

// jq 1.6 (Debian 12) exits 0 for empty input, so a lost answer must never reach jq as an empty file.
it('treats a lost answer as one without an error code, whatever jq the server has', () => {
  expect(run(`
    curl() { echo sent >>"$TMP_DIR/sends"; echo 000; return 52; }
    pending_registry_state() { echo none; }
    DB_RETURN=true PAYLOAD_FILE=payload
    apply_with_backup || :
    cat "$TMP_DIR/migration-response.json"
    wc -l <"$TMP_DIR/sends" | tr -d ' '
    [ ! -e "$TMP_DIR/no-return" ] && echo return-kept`)).toBe('null\n1\nreturn-kept');
});

it('limits the wait for an answer only where the database has its own limit', () => {
  expect(run(`
    curl() { while [ "$1" != --max-time ]; do shift; done; echo "$2" >>"$TMP_DIR/limits"; echo 200; }
    for endpoint in sellf_export apply_migration sellf_return; do migration_rpc $endpoint '{}'; done
    DB_EXPORT_INSTALLED=true
    migration_rpc apply_migration '{}'
    tr '\\n' ' ' <"$TMP_DIR/limits"`).replaceAll('null\n', '')).toBe('70 0 135 70');
});

it('limits the migration only after the export was installed', () => {
  const install = (answer: string) => run(`
    INSTALL_DIR=$TMP_DIR DB_SQL=../supabase/upgrade
    sleep() { :; }
    migration_rpc() { echo '0 400' >"$TMP_DIR/migration-response.status"; ${answer}; }
    database_backup >/dev/null 2>&1 || :
    echo "\${DB_EXPORT_INSTALLED:-false}"`);
  expect(install(`[ "$1" = apply_migration ] && echo '{"success":true,"skipped":false}'`)).toBe('true');
  expect(install('return 1')).toBe('false');
});

it('removes the unfinished copy when an update is interrupted', () => {
  expect(run(`
    INSTALL_DIR=$TMP_DIR/shop DB_SQL=../supabase/upgrade
    mkdir "$INSTALL_DIR"
    migration_rpc() {
      [ "$1" = apply_migration ] && { echo '{"success":true,"skipped":false}'; return; }
      kill -INT $$; sleep 1
    }
    exec 3>&1
    trap 'exit 1' INT
    trap 'drop_partial_backup; ls -A "$INSTALL_DIR/.database-backups" | wc -l | tr -d " " >&3; rm -rf "$TMP_DIR"; exit 0' EXIT
    database_backup || :`)).toBe('0');
});
