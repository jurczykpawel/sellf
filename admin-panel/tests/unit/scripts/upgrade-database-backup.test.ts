import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const source = readFileSync('scripts/upgrade.sh', 'utf8');
const helpers = source.split('# database-backup:start')[1]?.split('# database-backup:end')[0];

it('verifies database pages before accepting the export', () => {
  expect(helpers).toBeDefined();
  const run = (sha: string, count: number) => execFileSync('bash', ['-ec', `
    ${helpers}
    migration_rpc() {
      if [[ "$2" == *'"tbl":""'* ]]; then
        echo '{"list":[["t",1,${count}]]}'
      else
        echo '{"data":"abc\\n","sha":"${sha}"}'
      fi
    }
    export_pages
  `], { encoding: 'utf8' });
  const sha = 'edeaaff3f1774ad2888673770c6d64097e391bc362d7d6fb34982ddf0efd18cb';
  expect(run(sha, 1)).toBe('abc\n');
  expect(() => run('wrong', 1)).toThrow();
  expect(() => run(sha, 2)).toThrow();
});

it('backs up before maintenance and attempts database return before code rollback', () => {
  expect(source.indexOf('! database_backup')).toBeGreaterThan(source.indexOf('# ===== STEP 5:'));
  expect(source.indexOf('! database_backup')).toBeLessThan(source.indexOf('\nmaintenance_begin\n'));
  const end = source.match(/^end_change\(\) \{[\s\S]*?^\}/m)![0];
  expect(end.indexOf('|| return_database')).toBeGreaterThan(0);
  expect(end.indexOf('|| return_database')).toBeLessThan(end.indexOf('rollback_code'));
});

it('stops before starting the export when disk space is exhausted', () => {
  const script = `
    set -euo pipefail
    ${helpers}
    INSTALL_DIR=$(mktemp -d)
    trap 'rm -rf "$INSTALL_DIR"' EXIT
    df() { echo 'disk 0 0 0'; }
    if database_backup; then exit 2; fi
    echo stopped`;
  expect(execFileSync('bash', ['-c', script], { encoding: 'utf8' })).toBe('stopped\n');
});

it.each(['none', 'all', 'unreadable'])('retries a rejected snapshot only for a clear rollback (%s)', state => {
  const script = `
    set -euo pipefail
    ${helpers}
    TMP_DIR=$(mktemp -d)
    trap 'rm -rf "$TMP_DIR"' EXIT
    DB_RETURN=true DB_FILE=backup BATCH_FILE=batch LAST_MIGRATION=version PAYLOAD_FILE=payload
    pending_registry_state() { echo "${state}"; }
    log() { :; }
    prepare_request() { echo plain > payload.tmp; }
    cd "$TMP_DIR"
    migration_rpc() {
      if [ -f payload.tmp ]; then echo retried; return 0; fi
      echo '{"code":"42501"}' > migration-response.json
      return 1
    }
    apply_with_backup || echo refused`;
  expect(execFileSync('bash', ['-c', script], { encoding: 'utf8' }).trim())
    .toBe(state === 'none' ? 'retried' : 'refused');
});

it.each(['40P01', '55P03', '42501'])('limits export retries for %s', code => {
  const script = `
    set -euo pipefail
    ${helpers}
    INSTALL_DIR=$(mktemp -d)
    trap 'rm -rf "$INSTALL_DIR"' EXIT
    TMP_DIR=$INSTALL_DIR DB_SQL=../supabase/upgrade
    sleep() { :; }
    log() { :; }
    migration_rpc() {
      echo request >>"$TMP_DIR/requests"
      echo '0 500' >"$TMP_DIR/migration-response.status"
      echo '{"code":"${code}"}' >"$TMP_DIR/migration-response.json"
      return 1
    }
    database_backup
    test "$DB_EXPORT_STATE" = '${code}'
    wc -l <"$TMP_DIR/requests"`;
  expect(Number(execFileSync('bash', ['-c', script], { encoding: 'utf8' }))).toBe(code === '42501' ? 1 : 6);
});

it.each(['ok','empty','lost','sql','transport','checksum','space','manual'])('handles %s during a page export', mode => {
  const script = `
    set -euo pipefail
    ${helpers}
    INSTALL_DIR=$(mktemp -d)
    trap 'rm -rf "$INSTALL_DIR"' EXIT
    TMP_DIR=$INSTALL_DIR DB_SQL=../supabase/upgrade DB_EXPORT_STATE="" MANUAL_RETURN=${mode === 'manual'}
    log() { :; }
    retry() { shift; "$@" >/dev/null; }
    migration_rpc() {
      echo '0 200' >"$TMP_DIR/migration-response.status"
      case "$1:$2" in
        apply_migration:*) echo '{"success":true,"skipped":false}' ;;
        *copy*|*finish*) echo '{}' ;;
        *'"tbl":""'*) echo '{"list":[["t",${mode === 'empty' ? 32 : 1},${mode === 'lost' ? 2 : 1}]],"bytes":${mode === 'space' ? 100000000000000 : 1000}}' ;;
        *'"b":16'*) echo '{"data":null,"sha":null}' ;;
        *) case ${mode} in
          sql|manual|transport)
            echo '${mode === 'transport' ? '18 500' : '0 500'}' >"$TMP_DIR/migration-response.status"
            echo '{"code":"57014"}' >"$TMP_DIR/migration-response.json"; return 1 ;;
          *) echo '{"data":"abc\\n","sha":"${mode === 'checksum' ? 'bad' : 'edeaaff3f1774ad2888673770c6d64097e391bc362d7d6fb34982ddf0efd18cb'}"}' ;;
        esac ;;
      esac
    }
    if database_backup; then
      if [ -n "$DB_EXPORT_STATE" ]; then echo "$DB_EXPORT_STATE"; else gzip -dc "$DB_FILE"; fi
    else echo failed; fi`;
  expect(execFileSync('bash',['-c',script],{encoding:'utf8'}).trim()).toBe(mode === 'ok' || mode === 'empty' ? 'abc' : mode === 'sql' ? '57014' : 'failed');
});
