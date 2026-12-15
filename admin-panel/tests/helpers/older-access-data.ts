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
export const markIndependentGrants = between("SELECT set_config('sellf.access_recompute', 'on', true)", "AND NOT independent_access ? 'kind';");
/** Both, in the order the migration runs them. */
export const olderAccessData = `${markOrderTerms}\n${markIndependentGrants}`;

/**
 * Data as 12.0/12.1 saved it, moved by the 12.2 migration into the shared tables (which refuse the older shapes).
 * `write` changes `pg_temp.payment_transactions` and `pg_temp.user_product_access`, copies of the buyer's rows,
 * into the older shapes; the migration statements run on the copies and the migrated access terms and independent
 * grants are written back, without recomputing or announcing anything, as the migration does. Runs in the caller's
 * transaction.
 */
export function olderData(user: string, write: string): string {
  return `CREATE TEMP TABLE payment_transactions ON COMMIT DROP AS SELECT * FROM public.payment_transactions WHERE user_id='${user}';
    CREATE TEMP TABLE user_product_access ON COMMIT DROP AS SELECT * FROM public.user_product_access WHERE user_id='${user}';
    ${write}
    ${olderAccessData.replace(/public\.(payment_transactions|user_product_access)\b/g, 'pg_temp.$1')}
    SELECT set_config('sellf.access_recompute', 'on', true), set_config('sellf.import_batch', '1', true);
    UPDATE public.payment_transactions t SET access_terms=o.access_terms FROM pg_temp.payment_transactions o
      WHERE t.id=o.id AND t.access_terms IS DISTINCT FROM o.access_terms;
    UPDATE public.user_product_access a SET independent_access=o.independent_access FROM pg_temp.user_product_access o
      WHERE a.id=o.id AND a.independent_access IS DISTINCT FROM o.independent_access;
    SELECT set_config('sellf.access_recompute', '', true), set_config('sellf.import_batch', '', true);
    DROP TABLE pg_temp.payment_transactions, pg_temp.user_product_access;`;
}

/** The body of the one access rule, to check it holds no branch for data of an earlier release. */
export const accessEntitledEndSource = between('CREATE FUNCTION public.access_entitled_end(', 'REVOKE EXECUTE ON FUNCTION public.access_entitled_end');
