import { execFileSync, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { databaseReturnSql } from './fixtures/database-return';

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
    ['second changed row', first, second, 'ok|0'],
    // Both tables are already in the preview. Only the counts should veto these returns.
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
    TMP_DIR=$(mktemp -d)
    trap 'rm -rf "$TMP_DIR"' EXIT
    LOG_FILE=$TMP_DIR/log DB_FILE=copy DB_RETURN=true PM2_NAME=fixture PM2_BIN=true MANUAL_RETURN=true
    pm2_status() { echo stopped; }
    log() { :; }
    sleep() { echo "wait $1"; }
    restore_rpc() { return 1; }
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
