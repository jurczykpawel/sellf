import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { expect, it, describe } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const sql = (name: string) => readFileSync('../supabase/upgrade/' + name + '.sql', 'utf8');
const runner = readFileSync('scripts/upgrade.sh', 'utf8');

it('distinguishes confirmed manual return from automatic recovery', () => {
  expect(sql('return')).toContain('confirmed jsonb default null');
  expect(runner).toContain('DB_PREVIEW');
  expect(runner).toContain('New orders will remain only');
});

it('guards the database space threshold and retries transient export SQL errors', () => {
  expect(sql('copy')).toContain('pg_database_size');
  expect(runner).toContain('40P01');
});

it('documents manual losses in both languages', () => {
  for (const prefix of ['', 'pl/']) {
    expect(readFileSync('../docs-site/src/content/docs/' + prefix + 'ui-upgrades.md', 'utf8')).toContain('DROP FUNCTION');
  }
});

describe.skipIf(process.env.SELLF_RETURN_TEST !== 'sellf-kb2')('isolated database guards', () => {
  const name = 'seller_' + randomUUID().replaceAll('-', '');
  function run(query: string) {
    const db = getTestDatabaseContainer();
    expect(db).toBe('supabase_db_sellf-kb2');
    return execFileSync('docker', ['exec','-i',db,'psql','-U','postgres','-qAt','-v','ON_ERROR_STOP=1'], {
      input: "begin; set local search_path=''; set local client_min_messages=error; " + query + '; rollback;', encoding:'utf8',
    }).trim();
  }
  it.each([
    'alter table public.products alter column price set default 17',
    'alter table public.products alter column name drop not null',
    'alter table public.products disable row level security',
    'alter table public.products force row level security',
    'alter table public.products set (fillfactor=75)',
    'create publication seller_pub for table public.products',
    'create schema seller_view; create view seller_view.v as select public.is_admin()',
    'create policy seller_policy on storage.objects using(public.is_admin())',
    'create trigger seller_trigger after insert on auth.users for each row execute function public.handle_new_user_registration()',
    'create schema seller_other; create table seller_other.t(x boolean default public.is_admin())',
    'create or replace function public.is_admin() returns boolean language sql as $$select false$$',
  ])('detects %s', change => {
    expect(run(`create schema sellf_backup; ${sql('catalog')}
      create temporary table baseline as select sellf_backup.catalog() c;
      ${change}; select c<>sellf_backup.catalog() from baseline`)).toBe('t');
  });
  it('retires old return points and orphaned export functions before any ordinary export', () => {
    expect(run(`create schema sellf_backup; comment on schema sellf_backup is 'Sellf upgrade v1';
      create function public.sellf_export(text,int) returns int language sql as $$select 1$$;
      comment on function public.sellf_export(text,int) is 'Sellf export v1';
      set local sellf.stage='update'; ${sql('copy')}
      select to_regnamespace('sellf_backup') is null, to_regprocedure('public.sellf_export(text,int)') is null`)).toBe('t|t');
  });
  it('keeps the active return point when the manual export starts', () => {
    expect(run(`create schema sellf_backup; comment on schema sellf_backup is 'Sellf upgrade v1';
      create table sellf_backup.marker(id int);
      set local sellf.stage='manual'; ${sql('copy')}
      select to_regclass('sellf_backup.marker') is not null`)).toBe('t');
  });
  it('only reloads schema_migrations in the platform registry schema', () => {
    expect(run(`create schema sellf_backup;
      create table supabase_migrations.${name}(id int);
      create table sellf_backup.supabase_migrations__${name} as select 5 id;
      ${sql('load')} select count(*) from supabase_migrations.${name}`)).toBe('0');
  });
  it('loads by column name including identity, omitting generated values', () => {
    expect(run(`create schema sellf_backup;
      create table public.${name}(id int generated always as identity, a text,b text,total text generated always as (a||b) stored);
      create table sellf_backup.public__${name} as select 5 id,'B'::text b,'A'::text a,'AB'::text total;
      ${sql('load')} select id,a,b,total from public.${name}`)).toBe('5|A|B|AB');
  });
  it('skips the persistent copy just below the free plan ceiling', () => {
    const nearLimit = sql('copy').replace('pg_database_size(current_database())', '449999999');
    expect(() => run(nearLimit)).toThrow('Database backup would exceed 450 MB');
  });
  it('keeps multiline JSON on one JSONL line', () => {
    expect(run(`create table public.${name} as select '{"x":
      1}'::json data; ${sql('copy')} ${sql('export')} set local request.jwt.claim.role='service_role';
      select array_length(string_to_array(public.sellf_export('public__${name}',0)->>'data',chr(10)),1)`)).toBe('2');
  });
  it('budgets space for WAL during export', () => {
    const nearLimit = sql('copy').replace('pg_database_size(current_database())', '1899999999');
    expect(() => run("set local sellf.exporting='yes';" + nearLimit)).toThrow('disk');
  });
  it('exports long table names and clears a previous owned return function', () => {
    const long = name + 'x'.repeat(22);
    expect(run(`create table public.${long} as select 1 n;
      create schema sellf_backup; comment on schema sellf_backup is 'Sellf upgrade v1';
      create function public.sellf_return(boolean) returns int language sql as $$select 1$$;
      comment on function public.sellf_return(boolean) is 'Sellf return v1';
      ${sql('copy')} ${sql('export')} set local request.jwt.claim.role='service_role';
      select to_regprocedure('public.sellf_return(boolean)') is null,
        (public.sellf_export('table_'||md5('public__${long}'),0)->>'data')::json->>0`)).toBe(`t|public__${long}`);
  });
});
