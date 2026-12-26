import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const sql = (name: string) => readFileSync('../supabase/upgrade/' + name + '.sql', 'utf8');
const template = (version: string) => gunzipSync(readFileSync('../supabase/upgrade/' + version + '.gz')).toString();

// Every DDL and permission change including the simulated release is rolled back.
describe.skipIf(process.env.SELLF_RETURN_TEST !== 'sellf-kb2')('return permissions on the disposable 12.6 stack', () => {
  function run(inject: boolean) {
    const db = getTestDatabaseContainer();
    expect(db).toBe('supabase_db_sellf-kb2');
    const [old, ...ddl] = template('20261222120000').split('\n');
    const target = template('20261225090000').split('\n')[0];
    const restore = sql('return').replace('-- target here', target)
      .replace('-- rebuild here', () => sql('clear') + ddl.join('\n').replace('-- load rows here', () => sql('load')))
      .replace(/(?=if sellf_backup\.acl_snapshot\(\) is distinct|drop schema sellf_backup cascade;)/,
        inject ? 'grant select on public.categories to anon;\n' : '');
    const migration = readFileSync('../supabase/migrations/20261225090000_release_2026_12_7.sql', 'utf8');
    // Independent check for all roles, including PG 17 MAINTAIN.
    const relationGrants = `select jsonb_agg(entry order by entry) from (
      select jsonb_build_array(c.oid::regclass::text, g.grantor, g.grantee, g.privilege_type, g.is_grantable) entry
      from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) g
      where c.relnamespace in ('public'::regnamespace,'private'::regnamespace) and c.relkind in ('r','v','m','p')
    ) rights`;
    return execFileSync('docker', ['exec','-i',db,'psql','-U','postgres','-qAt','-v','ON_ERROR_STOP=1'], {
      encoding: 'utf8', input: `
      begin; set local search_path=''; set local request.jwt.claim.role='service_role';
      set local client_min_messages=error;
      revoke select on public.categories from anon;
      grant select(id) on public.categories to anon with grant option;
      grant usage on schema private to public;
      alter default privileges for role postgres in schema private grant select on tables to authenticated;
      create temp table expected as select (${relationGrants}) grants;
      ${sql('copy')} ${sql('catalog')} ${sql('guard').replace('-- manifest here',old)}
      ${migration}
      ${restore}
      do $check$ begin perform public.sellf_return(false);
        exception when raise_exception then perform set_config('test.refusal',sqlerrm,true); end $check$;
      select coalesce(current_setting('test.refusal',true),'ok'),
        has_table_privilege('anon','public.categories','select'),
        has_column_privilege('anon','public.categories','id','select with grant option'),
        has_schema_privilege('anon','private','usage'),
        exists(select from supabase_migrations.schema_migrations where version='20261225090000'),
        to_regnamespace('sellf_backup') is not null,
        (select grants from pg_temp.expected)=(${relationGrants});
      rollback;`,
    }).trim().split('\n').at(-1);
  }

  it('restores a seller revocation, a column grant option and PUBLIC schema usage', () => {
    expect(run(false)).toBe('ok|f|t|t|f|f|t');
  }, 30000);

  it('rolls back the entire return on a final ACL mismatch', () => {
    expect(run(true)).toBe('Permission mismatch|f|t|t|t|t|f');
  }, 30000);
});
