import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const sql = (name: string) => readFileSync('../supabase/upgrade/' + name + '.sql', 'utf8');
const template = (version: string) => gunzipSync(readFileSync('../supabase/upgrade/' + version + '.gz')).toString();

/** The release pair of the automatic return, read from the one block in upgrade.sh. */
export const pair = (() => {
  const source = readFileSync('scripts/upgrade.sh', 'utf8');
  const value = (name: string) => {
    const found = source.match(new RegExp(`^${name}=(\\S+)$`, 'm'));
    if (!found) throw new Error(`Missing ${name} in upgrade.sh`);
    return found[1];
  };
  const from = value('RETURN_FROM'), to = value('RETURN_TO');
  const fromMigration = value('RETURN_FROM_MIGRATION'), toMigration = value('RETURN_TO_MIGRATION');
  return {
    from, to, fromMigration, toMigration,
    fromVersion: fromMigration.split('_')[0],
    toVersion: toMigration.split('_')[0],
    shell: `RETURN_FROM=${from} RETURN_TO=${to} RETURN_FROM_MIGRATION=${fromMigration} RETURN_TO_MIGRATION=${toMigration}`,
  };
})();

/** PostgREST lists a function shortly after its transaction commits; until then it answers PGRST202. */
export async function returnListed(url: string, key: string) {
  for (let i = 0; i < 100; i++) {
    const answer = await fetch(`${url}/rest/v1/rpc/sellf_return`, {
      method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: '{"preview":true}',
    }).then(response => response.json());
    if (answer?.code !== 'PGRST202') return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('sellf_return is not listed by the API');
}

export function databaseReturnSql(inject = false) {
  const [old, ...ddl] = template(pair.fromVersion).split('\n');
  const target = template(pair.toVersion).split('\n')[0];
  const restore = sql('return').replace('__to_version__', pair.toVersion)
    .replace('__to_name__', pair.toMigration.slice(pair.toVersion.length + 1))
    .replace('-- target here', target)
    .replace('-- rebuild here', () => sql('clear') + ddl.join('\n').replace('-- load rows here', () => sql('load')))
    .replace(/(?=if sellf_backup\.acl_snapshot\(\) is distinct|drop schema sellf_backup cascade;)/,
      inject ? 'grant select on public.categories to anon;\n' : '');
  const migration = readFileSync(`../supabase/migrations/${pair.toMigration}.sql`, 'utf8');
  return `${sql('copy')} ${sql('catalog')} ${sql('guard').replace('-- manifest here',old)}
      ${migration}
      ${restore}`;
}
