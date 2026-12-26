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
  expect(source.indexOf('! database_backup')).toBeLessThan(source.indexOf('# ===== STEP 5b'));
  expect(source.split('# ===== STEP 9:')[1].match(/return_database\s+if rollback_code/g)).toHaveLength(2);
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

it.each(['none', 'all', 'unreadable'])('retries a timed out snapshot only for a clear rollback (%s)', state => {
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
      echo '{"code":"57014"}' > migration-response.json
      return 1
    }
    apply_with_backup || echo refused`;
  expect(execFileSync('bash', ['-c', script], { encoding: 'utf8' }).trim())
    .toBe(state === 'none' ? 'retried' : 'refused');
});
