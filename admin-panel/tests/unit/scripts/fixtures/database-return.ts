import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const sql = (name: string) => readFileSync('../supabase/upgrade/' + name + '.sql', 'utf8');
const template = (version: string) => gunzipSync(readFileSync('../supabase/upgrade/' + version + '.gz')).toString();

export function databaseReturnSql(inject = false) {
  const [old, ...ddl] = template('20261222120000').split('\n');
  const target = template('20261225090000').split('\n')[0];
  const restore = sql('return').replace('-- target here', target)
    .replace('-- rebuild here', () => sql('clear') + ddl.join('\n').replace('-- load rows here', () => sql('load')))
    .replace(/(?=if sellf_backup\.acl_snapshot\(\) is distinct|drop schema sellf_backup cascade;)/,
      inject ? 'grant select on public.categories to anon;\n' : '');
  const migration = readFileSync('../supabase/migrations/20261225090000_release_2026_12_7.sql', 'utf8');
  return `${sql('copy')} ${sql('catalog')} ${sql('guard').replace('-- manifest here',old)}
      ${migration}
      ${restore}`;
}
