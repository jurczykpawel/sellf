#!/usr/bin/env bash
# Run only against a pristine local release schema. The caller supplies the version and container.
set -euo pipefail
cd "$(dirname "$0")"
db="${2:?local database container}"
dump() {
  docker exec "$db" pg_dump -U postgres -s -n public -n private --section="$1" |
    sed -E '/^SET .*timeout = 0;|^CREATE SCHEMA public;|^ALTER SCHEMA public OWNER|^ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin |^\\(un)?restrict /d'
}
query() { docker exec -i "$db" psql -X -U postgres -qAt -v ON_ERROR_STOP=1; }
{
  { echo "set search_path='';"; sed '1d;$d' catalog.sql; } | query
  dump pre-data
  echo '-- load rows here'
  dump post-data
  query <<'SQL'
set search_path='';
select pg_get_triggerdef(oid)||';' from pg_trigger where tgrelid in ('auth.users'::regclass,'auth.identities'::regclass) and not tgisinternal order by tgname;
select format('alter publication %I add table %I.%I;',pubname,schemaname,tablename) from pg_publication_tables where schemaname='public' order by 1;
SQL
} | gzip -n >"${3:-$1.gz}"
