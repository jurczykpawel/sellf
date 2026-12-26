/**
 * Everything the public API roles (anon, authenticated) can reach, read from the live catalog and
 * compared with the reviewed list in client-access-matrix.expected.txt.
 *
 * A new table, column grant, policy, sequence or function that these roles can use fails here with
 * its name. When the access is intended, add the printed line to the list in the same commit, so the
 * review sees it; otherwise revoke it in the migration.
 *
 * REQUIRES: `npx supabase start` + `npx supabase db reset`.
 */

import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';

import { getTestDatabaseContainer } from '../../helpers/database-container';

const CONTAINER = getTestDatabaseContainer();
const EXPECTED = readFileSync(join(__dirname, 'client-access-matrix.expected.txt'), 'utf-8')
  .split('\n').filter((line) => line && !line.startsWith('#'));

/** One text line per privilege; names are sorted, so a fresh install and an upgraded shop read the same. */
const ACCESS_QUERY = `
WITH roles(role) AS (VALUES ('anon'), ('authenticated')),
schemas AS (
  SELECT oid, nspname FROM pg_namespace
  WHERE nspname = 'public' OR (nspowner = 'postgres'::regrole AND nspname !~ '^pg_')
), relations AS (
  SELECT c.oid, s.nspname || '.' || c.relname AS name, c.relkind, c.relrowsecurity,
    coalesce('security_invoker=on' = ANY(c.reloptions) OR 'security_invoker=true' = ANY(c.reloptions), false) AS invoker
  FROM pg_class c JOIN schemas s ON s.oid = c.relnamespace
  WHERE NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
), lines(line) AS (
  SELECT 'schema | ' || nspname || ' | ' || role || ' | ' || p
  FROM schemas, roles, unnest(ARRAY['USAGE', 'CREATE']) p WHERE has_schema_privilege(role, oid, p)
  UNION ALL
  SELECT CASE WHEN relkind IN ('r', 'p') THEN 'table' WHEN invoker THEN 'view' ELSE 'owner-rights view' END
    || ' | ' || name || ' | ' || role || ' | ' || string_agg(p, ',' ORDER BY p)
  FROM relations, roles, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
  WHERE relkind IN ('r', 'p', 'v', 'm', 'f') AND has_table_privilege(role, oid, p)
  GROUP BY relkind, invoker, name, role
  UNION ALL
  SELECT 'columns | ' || name || ' | ' || role || ' | ' || p || ' | ' || string_agg(attname, ',' ORDER BY attname COLLATE "C")
  FROM relations JOIN pg_attribute ON attrelid = oid AND attnum > 0 AND NOT attisdropped,
    roles, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p
  WHERE relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT has_table_privilege(role, oid, p) AND has_column_privilege(role, oid, attnum, p)
  GROUP BY name, role, p
  UNION ALL
  SELECT 'sequence | ' || name || ' | ' || role || ' | ' || string_agg(p, ',' ORDER BY p)
  FROM (SELECT * FROM relations WHERE relkind = 'S') s, roles, unnest(ARRAY['USAGE', 'SELECT', 'UPDATE']) p
  WHERE has_sequence_privilege(role, oid, p) GROUP BY name, role
  UNION ALL
  SELECT 'row security off | ' || name FROM relations WHERE relkind IN ('r', 'p') AND NOT relrowsecurity
    AND EXISTS (SELECT 1 FROM roles WHERE has_schema_privilege(role, split_part(name, '.', 1), 'USAGE'))
  UNION ALL
  SELECT 'function | ' || s.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') | '
    || role || ' | ' || CASE WHEN prosecdef THEN 'definer' ELSE 'invoker' END
  FROM pg_proc p JOIN schemas s ON s.oid = p.pronamespace, roles
  WHERE has_schema_privilege(role, s.oid, 'USAGE') AND has_function_privilege(role, p.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  UNION ALL
  SELECT regexp_replace('policy | ' || schemaname || '.' || tablename || ' | ' || policyname || ' | ' || cmd || ' | ' || permissive || ' | '
    || array_to_string(ARRAY(SELECT unnest(p.roles) ORDER BY 1), ',')
    || ' | using ' || coalesce(qual, '-') || ' | check ' || coalesce(with_check, '-'), '\\s+', ' ', 'g')
  FROM pg_policies p
  WHERE (schemaname IN (SELECT nspname FROM schemas) OR schemaname IN ('storage', 'realtime'))
    AND p.roles && ARRAY['public', 'anon', 'authenticated']::name[]
  UNION ALL
  SELECT 'realtime | ' || schemaname || '.' || tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
) SELECT line FROM lines ORDER BY line COLLATE "C";`;

function readAccess(setup = ''): string[] {
  return execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'], {
    input: `BEGIN;\n${setup}\n${ACCESS_QUERY}\nROLLBACK;`,
    encoding: 'utf-8',
    timeout: 30000,
  }).split('\n').filter(Boolean);
}

const added = (lines: string[]) => lines.filter((line) => !EXPECTED.includes(line));

describe('access of the public API roles', () => {
  it('matches the reviewed list', () => {
    const actual = readAccess();
    expect({ unexpected: added(actual), missing: EXPECTED.filter((line) => !actual.includes(line)) })
      .toEqual({ unexpected: [], missing: [] });
  });

  it('names a new table, column grant, policy, view and function', () => {
    const before = readAccess();
    const after = readAccess(`
      CREATE TABLE public.matrix_probe (id integer, note text);
      GRANT SELECT (id) ON public.matrix_probe TO anon;
      GRANT DELETE ON public.matrix_probe TO authenticated;
      CREATE POLICY matrix_probe_read ON public.matrix_probe FOR SELECT USING (true);
      CREATE VIEW public.matrix_probe_view AS SELECT id FROM public.matrix_probe;
      GRANT SELECT ON public.matrix_probe_view TO anon;
      CREATE FUNCTION public.matrix_probe_fn(p_id uuid) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = '' AS 'SELECT 1';
      GRANT EXECUTE ON FUNCTION public.matrix_probe_fn(uuid) TO anon;
      REVOKE EXECUTE ON FUNCTION public.matrix_probe_fn(uuid) FROM PUBLIC, authenticated;`);

    expect(after.filter((line) => !before.includes(line))).toEqual([
      'columns | public.matrix_probe | anon | SELECT | id',
      'function | public.matrix_probe_fn(p_id uuid) | anon | definer',
      'owner-rights view | public.matrix_probe_view | anon | SELECT',
      'policy | public.matrix_probe | matrix_probe_read | SELECT | PERMISSIVE | public | using true | check -',
      'row security off | public.matrix_probe',
      'table | public.matrix_probe | authenticated | DELETE',
    ]);
  });

  it('names a policy whose rule was widened', () => {
    const lines = added(readAccess('ALTER POLICY "Self view" ON public.profiles USING (true);'));
    expect(lines).toEqual(['policy | public.profiles | Self view | SELECT | PERMISSIVE | public | using true | check -']);
  });
});
