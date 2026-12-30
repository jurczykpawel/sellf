import { execFileSync, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { databaseReturnSql, pair } from './fixtures/database-return';

describe.skipIf(process.env.SELLF_RETURN_TEST !== 'sellf-kb2')('manual database return', () => {
  const id = randomUUID();
  const key = id.replaceAll('-', '');
  const email = key + '@kb2.test';
  const first = `update public.products set price=10 where slug='${key}a'`;
  const second = `update public.products set price=20 where slug='${key}b'`;
  const orderNumber = randomInt(10000000, 20000000);
  const order = (suffix: number) => `insert into public.payment_transactions(order_number,customer_email,amount,currency,session_id,provider_payment_ref)
    values (${orderNumber + suffix},'${email}',100,'PLN','cs_${key}${suffix}','pi_${key}${suffix}')`;
  const account = (prefix: string) => `insert into auth.users(id,email) values(gen_random_uuid(),'${prefix}${email}')`;
  const denied = 'Data changed since preview';
  it.each([
    ['session refresh', '', `update auth.sessions set refreshed_at=now() where id='${id}'`, 'ok|0'],
    ['second changed row after export', first, second, denied + '|0'],
    // Both tables are already in the preview.
    ['new order survives', order(1), order(2), denied + '|2'],
    ['new account', account('before'), account('after'), denied + '|0'],
    ['first product change', '', first, denied + '|0'],
  ])('%s', (_, before, after, expected) => {
    const db = getTestDatabaseContainer();
    expect(db).toBe('supabase_db_sellf-kb2');
    const result = execFileSync('docker', ['exec','-i',db,'psql','-U','postgres','-qAt','-v','ON_ERROR_STOP=1'], {
      encoding: 'utf8', input: `
      begin; set local search_path=''; set local request.jwt.claim.role='service_role';
      set local client_min_messages=error;
      insert into auth.users(id,email) values('${id}','${email}');
      insert into auth.sessions(id,user_id) values('${id}','${id}');
      insert into public.products(name,slug) values ('a','${key}a'),('b','${key}b');
      ${databaseReturnSql()}
      ${before};
      do $check$ declare shown jsonb := public.sellf_return(true); begin
        if shown ? 'snapshot' then raise exception 'Unexpected snapshot'; end if;
        ${after};
        begin perform public.sellf_return(false,shown);
        exception when raise_exception then perform set_config('test.refusal',sqlerrm,true); end;
      end $check$;
      select coalesce(current_setting('test.refusal',true),'ok'),count(*) from public.payment_transactions
        where customer_email='${email}'; rollback;`,
    });
    expect(result.trim().split('\n').at(-1)).toBe(expected);
  }, 30000);
});

const source = readFileSync('scripts/upgrade.sh', 'utf8');
const block = source.slice(source.indexOf('return_database() {'), source.indexOf('MIGRATION_UNKNOWN=""'));
it.each([
  ['0 500','{"code":"57014"}',false],
  ['0 502','<html>Bad gateway</html>',true],
  ['52 000','',true],
  ['0 200','{}',true],
  ['0 400','{"code":"P0001","message":"Data changed since preview"}',false],
] as const)('settles %s against the registry', (status, body, waits) => {
  const result = spawnSync('bash',['-c',`
    set -eu
    ${pair.shell}
    TMP_DIR=$(mktemp -d)
    trap 'rm -rf "$TMP_DIR"' EXIT
    LOG_FILE=$TMP_DIR/log DB_FILE=copy DB_RETURN=true PM2_NAME=fixture PM2_BIN=true MANUAL_RETURN=true
    pm2_status() { echo stopped; }
    log() { :; }
    sleep() { echo "wait $1"; }
    restore_rpc() { return 1; }
    cancel_change() { exit 1; }
    pending_registry_state() { echo registry >&3; echo all; }
    exec 3>&1
    echo '${status}' >"$TMP_DIR/migration-response.status"
    echo '${body}' >"$TMP_DIR/migration-response.json"
    ${block}
  `], { encoding:'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toBe('');
  expect(result.stdout.includes('wait 121')).toBe(waits);
  expect(result.stdout).toContain('registry');
  if (status === '0 400') expect(result.stdout).toContain('Run the command again');
});

it.each([[pair.from, true, true], [pair.to, true, false], [pair.from, false, false]] as const)(
  'requires matching backup %s and server.js=%s for automatic return', (version, server, allowed) => {
    const helpers = source.split('# database-backup:start')[1].split('# database-backup:end')[0];
    const gate = source.slice(source.indexOf('      if [ -n "$DB_FILE$DB_EXPORT_STATE"'), source.indexOf('    if [ "$MIGRATION_ERRORS" -ne 0 ]; then :'));
    const result = execFileSync('bash',['-ec',`
      ${helpers}
      DB_SQL=$(mktemp -d)
      trap 'rm -rf "$DB_SQL"' EXIT
      BACKUP_DIR=$DB_SQL DB_FILE=file DB_EXPORT_STATE='' DB_RETURN=false
      mkdir -p "$BACKUP_DIR/.next/standalone"
      echo ${version} >"$BACKUP_DIR/version.txt"
      ${server ? 'touch "$BACKUP_DIR/.next/standalone/server.js"' : ':'}
      touch "$DB_SQL/${pair.fromVersion}.gz"
      APPLIED='[{"version":"${pair.fromVersion}"}]'
      PENDING_MIGRATIONS=(${pair.toMigration})
      with_return_point() { :; }
      log() { :; }
      if true; then
      ${gate}
      echo "$DB_RETURN"
    `], { encoding:'utf8' });
    expect(result.trim()).toBe(String(allowed));
  });

it('stops before replacing a partial installation without the completed backup', () => {
  const result = spawnSync('bash', ['-c', `
    set -eu
    INSTALL_DIR=$(mktemp -d)
    trap 'rm -rf "$INSTALL_DIR"' EXIT
    mkdir "$INSTALL_DIR/.backup"
    touch "$INSTALL_DIR/.sellf-swap" "$INSTALL_DIR/.backup/version.txt"
    write_error() { echo "$1"; }
    ${source.slice(source.indexOf('BACKUP_DIR="$INSTALL_DIR/.backup"'), source.indexOf('# ===== STEP 5b:'))}
  `], { encoding: 'utf8' });
  expect(result.stdout).toContain('without a complete code backup');
  expect(result.status).toBe(1);
});

it.each([0, 1])('after a lost return answer, an empty registry counts only with catalog check exit %i', check => {
  const result = spawnSync('bash', ['-c', `
    set -eu
    ${pair.shell}
    TMP_DIR=$(mktemp -d)
    trap 'rm -rf "$TMP_DIR"' EXIT
    LOG_FILE=$TMP_DIR/log DB_FILE=copy DB_RETURN=true PM2_NAME=fixture PM2_BIN=true MAINTENANCE_FILE=marker
    pm2_status() { echo stopped; }
    log() { echo "$*"; }
    sleep() { :; }
    restore_rpc() { return 1; }
    pending_registry_state() { echo none; }
    database_returned() { return ${check}; }
    echo '52 000' >"$TMP_DIR/migration-response.status"
    : >"$TMP_DIR/migration-response.json"
    ${block}
    MIGRATION_PENDING_COUNT=1
    return_database
    [ "$DB_UNKNOWN" != true ] || { echo "\${FAILURE[0]} unknown=true"; exit 1; }
  `], { encoding: 'utf8' });
  const restored = check === 0;
  expect(result.stdout).toContain(restored ? 'Database restored.' : 'migration_state_unknown unknown=true');
  expect(result.status).toBe(restored ? 0 : 1);
});

const earlier = '{"reason":"upgrade","started_at":"2026-12-29T00:00:00Z","run":"' + '0'.repeat(32) + '"}';
it.each([
  ['an earlier interrupted update', earlier, 0, false, true],
  ['a manual return after a lost response', earlier.replace('upgrade', 'migration_state_unknown'), 0, false, true],
  ['the seller', 'closed for stocktaking', 0, true, true],
  ['an earlier interrupted update, restored version unconfirmed', earlier, 1, true, false],
] as const)('after the code rollback handles maintenance left by %s', (_, marker, started, stays, confirmed) => {
  const manual = marker.includes('migration_state_unknown');
  const part = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  const result = spawnSync('bash', ['-c', `
    set -eu
    INSTALL_DIR=$(mktemp -d)
    trap 'rm -rf "$INSTALL_DIR"' EXIT
    BACKUP_DIR=$INSTALL_DIR/.backup SWAP_FILE=$INSTALL_DIR/.sellf-swap MAINTENANCE_FILE=$INSTALL_DIR/MAINTENANCE
    LOG_FILE=/dev/null PM2_BIN=true PM2_NAME=fixture APP_BIND=0.0.0.0 RETURN_FROM=${pair.from}
    mkdir -p "$BACKUP_DIR/.next/standalone"
    touch "$BACKUP_DIR/.next/standalone/server.js" "$BACKUP_DIR/.complete"
    log() { echo "$*"; }
    read_env_value() { :; }
    load_pm2_environment() { :; }
    start_app() { return ${started}; }
    save_pm2() { :; }
    matching_backup() { :; }
    ${part('MAINTENANCE_OURS=""', 'maintenance_current() {')}
    ${part('maintenance_current() {', '# Writes this run')}
    ${part('maintenance_on_exit() {', '# maintenance-file:end')}
    RESTORE_CODE=true SELLF_MAINTENANCE=true
    ln "$BACKUP_DIR/.complete" "$SWAP_FILE"
    ${part('rollback_code() {', '# ===== STEP 6: STOP PM2')}
    echo '${marker}' >"$MAINTENANCE_FILE"
    MAINTENANCE_EARLIER='${marker.startsWith('{') ? marker : ''}' DB_MESSAGE=" ${manual ? 'Database restored.' : 'Database remains upgraded. Backup: copy'}"
    rollback_code ${manual ? 'success' : ''} || echo unconfirmed
    maintenance_on_exit
    [ ! -e "$MAINTENANCE_FILE" ] || echo maintenance-stays
    [ ! -e "$SWAP_FILE" ] || echo marker-stays
  `], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.includes('maintenance-stays')).toBe(stays);
  expect(result.stdout).not.toContain('accepting orders');
  expect(result.stdout.includes('running ' + pair.from)).toBe(confirmed && !manual);
  expect(result.stdout.includes('startup was not confirmed')).toBe(!confirmed);
  expect(result.stdout.includes('marker-stays')).toBe(!confirmed);
});

it('keeps the backup marked when a code rollback stops halfway', () => {
  const rollback = source.slice(source.indexOf('rollback_code() {'), source.indexOf('\n}\n', source.indexOf('rollback_code() {')));
  const result = spawnSync('bash', ['-c', `
    INSTALL_DIR=$(mktemp -d)
    trap 'rm -rf "$INSTALL_DIR"' EXIT
    BACKUP_DIR=$INSTALL_DIR/.backup SWAP_FILE=$INSTALL_DIR/.sellf-swap LOG_FILE=/dev/null PM2_BIN=true PM2_NAME=fixture
    mkdir -p "$BACKUP_DIR/.next/standalone"
    touch "$BACKUP_DIR/.next/standalone/server.js" "$BACKUP_DIR/.complete"
    log() { :; }
    RESTORE_CODE=true
    ln "$BACKUP_DIR/.complete" "$SWAP_FILE"
    load_pm2_environment() { :; }
    cp() { echo copying; return 1; }
    ${rollback}
    }
    ${source.match(/^replace_files\(\) \{[\s\S]*?^\}/m)![0]}
    rollback_code || [ ! "$SWAP_FILE" -ef "$BACKUP_DIR/.complete" ] || echo marked
  `], { encoding: 'utf8' });
  expect(result.stdout.trim()).toBe('copying\nmarked');
});

it('leaves the shop running and unchanged when the swap marker cannot be linked', () => {
  const result = spawnSync('bash', ['-c', `
    set -eu
    INSTALL_DIR=$(mktemp -d) EXTRACT_DIR=/nonexistent DB_SQL=/nonexistent
    trap 'rm -rf "$INSTALL_DIR"' EXIT
    echo ${pair.from} >"$INSTALL_DIR/version.txt"
    log() { :; }
    PM2_NAME=fixture
    ln() { return 1; }
    fail_unchanged() { echo "refused: $2"; exit 1; }
    ${pair.shell}
    ${source.slice(source.indexOf('BACKUP_DIR="$INSTALL_DIR/.backup"'), source.indexOf('# ===== STEP 5b:'))}
    ${source.slice(source.indexOf('# Both operations pin'), source.indexOf('if [ "${MANUAL_RETURN:-false}" != true ] &&'))}
    echo continued
  `], { encoding: 'utf8' });
  expect(result.stdout).toMatch(/refused: .*same filesystem/);
  expect(result.status).toBe(1);
});

it('prints an unknown outcome and can then finish a committed manual return without another export', () => {
  const script = `
    set -eu
    INSTALL_DIR=$(mktemp -d)
    trap 'rm -rf "$INSTALL_DIR"' EXIT
    APPLIED_STATE=ok MANUAL_RETURN=true DB_FILE=copy TMP_DIR=$INSTALL_DIR LOG_FILE=/dev/null
    DB_SQL=../supabase/upgrade
    PM2_NAME=fixture PM2_BIN=true MAINTENANCE_FILE=marker EXTRACT_DIR=$INSTALL_DIR
    mkdir -p "$INSTALL_DIR/.backup/.next/standalone"
    touch "$INSTALL_DIR/.backup/.next/standalone/server.js"
    echo ${pair.from} >"$INSTALL_DIR/.backup/version.txt"
    echo ${pair.to} >"$INSTALL_DIR/version.txt"
    echo '0 400' >"$INSTALL_DIR/migration-response.status"
    restore_rpc() { return 1; }
    pm2_status() { echo stopped; }
    pending_registry_state() { echo unreadable; }
    end_change() { [ "$?" != 0 ] || [ "$RESTORE_CODE" != true ] || echo code-only; }
    migration_rpc() {
      [ "$1" = apply_migration ] || exit 7
      echo '{"code":"PT200","message":"Release matches"}'
    }
    ${source.split('# database-backup:start')[1].split('# database-backup:end')[0]}
    database_backup() { exit 8; }
    ( trap 'echo "\${FAILURE[1]}"' EXIT
    ${block} ) || :
    trap 'end_change; rm -rf "$INSTALL_DIR"' EXIT
    APPLIED='[{"version":"${pair.fromMigration}"}]'
    ${source.slice(source.indexOf('BACKUP_DIR="$INSTALL_DIR/.backup"'), source.indexOf('# ===== STEP 5b:'))}
    ${block}
  `;
  const result = spawnSync('bash',['-c',script],{encoding:'utf8'});
  expect(result.stdout + result.stderr).toMatch(/could not be verified/);
  expect(result.stdout).toContain('code-only');
  expect(result.status).toBe(0);
});

it.each([['sellf_export',18],['sellf_export',0],['apply_migration',0]] as const)(
  'redacts %s response with curl exit %i', (endpoint, rc) => {
    const log = execFileSync('bash',['-ec',`
      TMP_DIR=$(mktemp -d)
      trap 'rm -rf "$TMP_DIR"' EXIT
      SERVICE_KEY=fixture SUPABASE_URL=http://127.0.0.1 LOG_FILE=$TMP_DIR/log
      log() { echo "$*" >>"$LOG_FILE"; }
      curl() {
        echo '{"details":"Failing row contains (encrypted_password, buyer@example.test)","code":"23505","message":"duplicate key value"}' >"$TMP_DIR/migration-response.json"
        echo 500; return ${rc}
      }
      ${source.match(/migration_rpc\(\) \{[\s\S]*?\n\}/)?.[0]}
      migration_rpc ${endpoint} '{}' || :
      cat "$LOG_FILE"
    `],{encoding:'utf8'});
    expect(log).not.toMatch(/encrypted_password|buyer@example/);
    expect(log).toContain(endpoint);
    expect(log).toContain('500');
    expect(log).toContain('curl exit ' + rc);
    // Support needs the database error; only a complete response is trusted, never export messages.
    expect(log.includes('23505')).toBe(rc === 0);
    expect(log.includes('duplicate key value')).toBe(endpoint === 'apply_migration');
  });

it.skipIf(process.env.SELLF_RETURN_TEST !== 'sellf-kb2')('never reuses an order number on manual return', () => {
  const db = getTestDatabaseContainer();
  expect(db).toBe('supabase_db_sellf-kb2');
  const output = execFileSync('docker',['exec','-i',db,'psql','-U','postgres','-qAt','-v','ON_ERROR_STOP=1'],{
    encoding:'utf8', input: `
      begin; set local search_path=''; set local request.jwt.claim.role='service_role';
      set local client_min_messages=error;
      alter sequence public.payment_order_number_seq restart with 700000;
      ${databaseReturnSql()}
      select nextval('public.payment_order_number_seq');
      select public.sellf_return(false,public.sellf_return(true));
      select nextval('public.payment_order_number_seq'); rollback;`,
  });
  expect(output.trim().split('\n').at(-1)).toBe('700001');
},30000);

it.each([[pair.to, false, 0], [`${pair.to}-rc.2`, false, 0], [`v${pair.to}-rc.12`, false, 0], [pair.from, false, 1], [pair.from, true, 0], [`${pair.to}-beta`, false, 1]])(
  'manual return from installed version %s (database already back: %s) exits %i', (version, returned, status) => {
    const start = source.indexOf('  if [ "$APPLIED_STATE" != ok ] || ! matching_backup');
    const guard = source.slice(start, source.indexOf('  if registry_returned', start));
    const result = spawnSync('bash', ['-c', `
      ${pair.shell}
      INSTALL_DIR=$(mktemp -d); trap 'rm -rf "$INSTALL_DIR"' EXIT
      echo ${version} >"$INSTALL_DIR/version.txt"
      APPLIED_STATE=ok; matching_backup() { :; }; registry_returned() { ${returned}; }
      if true; then
      ${guard}
      fi`]);
    expect(result.status).toBe(status);
  });
