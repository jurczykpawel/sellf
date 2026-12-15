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
export const markOrderTerms = between('UPDATE public.payment_transactions t SET access_terms = (', "AND NOT k.value ? 'own');");
/** Independent grants without a kind become one added period. */
export const markIndependentGrants = between("SELECT set_config('sellf.access_recompute', 'on', true)", "AND NOT independent_access ? 'kind';");
/** Both, in the order the migration runs them. */
export const olderAccessData = `${markOrderTerms}\n${markIndependentGrants}`;

/** The body of the one access rule, to check it holds no branch for data of an earlier release. */
export const accessEntitledEndSource = between('CREATE FUNCTION public.access_entitled_end(', 'REVOKE EXECUTE ON FUNCTION public.access_entitled_end');
