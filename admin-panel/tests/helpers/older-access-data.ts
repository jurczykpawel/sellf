/** The statements of the 12.2 migration that move older access data into the shapes the access rule reads. */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const migration = readFileSync(path.resolve(__dirname, '../../../supabase/migrations/20261214120000_release_2026_12_2.sql'), 'utf8');
function between(start: string, end: string): string {
  const from = migration.indexOf(start);
  const to = migration.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`Migration block not found: ${start}`);
  return migration.slice(from, to + end.length);
}

/** Order terms not yet marked become the order's own period. */
export const markOrderTerms = between('UPDATE public.payment_transactions t SET access_terms = (', "WHERE NOT k.value ? 'own');");
/** Independent grants without a kind become an administrator's deadline. */
export const markIndependentGrants = between("SELECT set_config('sellf.access_recompute', 'on', true)", "SELECT set_config('sellf.access_recompute', '', true), set_config('sellf.import_batch', '', true);");
/** Both, in the order the migration runs them. */
export const olderAccessData = `${markOrderTerms}\n${markIndependentGrants}`;

/**
 * What the audit trigger of 12.0/12.1 recorded when an access got its older independent grant: the row before
 * and after the write, at the access version of that moment (the 12.2 migration reads it to know which orders
 * the grant covers). `copy` is the schema holding the rows in the older shape.
 */
export const auditOlderGrants = (copy: string) => `INSERT INTO public.audit_log(table_name, operation, old_values, new_values)
  SELECT 'user_product_access', 'UPDATE', to_jsonb(p), to_jsonb(o) FROM ${copy}.user_product_access o
  JOIN public.user_product_access p ON p.id = o.id WHERE o.independent_access IS DISTINCT FROM p.independent_access;`;

/**
 * Data as 12.0/12.1 saved it, moved by the 12.2 migration into the shared tables (which refuse the older shapes).
 * `olderWrite` copies the buyer's rows to `pg_temp.payment_transactions` and `pg_temp.user_product_access`, runs
 * `write` on the copies to give them the older shapes and records the older grants as 12.0/12.1 audited them.
 * Orders granted after it and before `upgrade` are bought on 12.1 after the older grant. `upgrade` runs the
 * migration statements on the copies and writes the migrated access terms and independent grants back, without
 * recomputing or announcing anything, as the migration does. Runs in the caller's transaction.
 */
export function olderWrite(user: string, write: string): string {
  return `CREATE TEMP TABLE payment_transactions ON COMMIT DROP AS SELECT * FROM public.payment_transactions WHERE user_id='${user}';
    CREATE TEMP TABLE user_product_access ON COMMIT DROP AS SELECT * FROM public.user_product_access WHERE user_id='${user}';
    ${write}
    ${auditOlderGrants('pg_temp')}`;
}
export function upgrade(user: string): string {
  // The copies take what the orders bought since olderWrite changed (new orders, the access version and end);
  // only the older shapes written by olderWrite stay.
  return `CREATE TEMP TABLE older_grants ON COMMIT DROP AS SELECT id, independent_access FROM pg_temp.user_product_access;
    DROP TABLE pg_temp.user_product_access;
    CREATE TEMP TABLE user_product_access ON COMMIT DROP AS SELECT * FROM public.user_product_access WHERE user_id='${user}';
    UPDATE pg_temp.user_product_access a SET independent_access=g.independent_access FROM older_grants g WHERE g.id=a.id;
    INSERT INTO pg_temp.payment_transactions SELECT * FROM public.payment_transactions p WHERE p.user_id='${user}'
      AND NOT EXISTS (SELECT 1 FROM pg_temp.payment_transactions o WHERE o.id=p.id);
    ${olderAccessData.replace(/public\.(payment_transactions|user_product_access)\b/g, 'pg_temp.$1')}
    SELECT set_config('sellf.access_recompute', 'on', true), set_config('sellf.import_batch', '1', true);
    UPDATE public.payment_transactions t SET access_terms=o.access_terms FROM pg_temp.payment_transactions o
      WHERE t.id=o.id AND t.access_terms IS DISTINCT FROM o.access_terms;
    UPDATE public.user_product_access a SET independent_access=o.independent_access FROM pg_temp.user_product_access o
      WHERE a.id=o.id AND a.independent_access IS DISTINCT FROM o.independent_access;
    SELECT set_config('sellf.access_recompute', '', true), set_config('sellf.import_batch', '', true);
    DROP TABLE pg_temp.payment_transactions, pg_temp.user_product_access, pg_temp.older_grants;`;
}
/** The older data and the upgrade at once. */
export function olderData(user: string, write: string): string {
  return `${olderWrite(user, write)}\n${upgrade(user)}`;
}

/** The body of the one access rule, to check it holds no branch for data of an earlier release. */
export const accessEntitledEndSource = between('CREATE FUNCTION public.access_entitled_end(', 'REVOKE EXECUTE ON FUNCTION public.access_entitled_end');
