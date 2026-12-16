/** The statements of the 12.2 migration that move older access data into the shapes the access rule reads. */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const migrations = path.resolve(__dirname, '../../../supabase/migrations');
const migration = readFileSync(path.join(migrations, '20261214120000_release_2026_12_2.sql'), 'utf8');
const release120 = readFileSync(path.join(migrations, '20261118000000_release_2026_12_0.sql'), 'utf8');
function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`Migration block not found: ${start}`);
  return text.slice(from, to + end.length);
}

/** Order terms not yet marked become the order's own period. */
export const markOrderTerms = between(migration, 'WITH states AS MATERIALIZED (', 'FROM marked m WHERE t.id = m.id;');
/** Independent grants without a kind become an administrator's deadline or an added period. */
export const markIndependentGrants = between(migration, "SELECT set_config('sellf.access_recompute', 'on', true)", "SELECT set_config('sellf.access_recompute', '', true), set_config('sellf.import_batch', '', true);");
/** Both, in the order the migration runs them. */
export const olderAccessData = `${markOrderTerms}\n${markIndependentGrants}`;

/** The trigger 12.0 and 12.1 kept independent grants with (12.1 did not change it), as a function of this session. */
const olderGrantTrigger = between(release120, 'CREATE FUNCTION public.retain_independent_access() RETURNS trigger', 'END $$;')
  .replace('public.retain_independent_access()', 'pg_temp.retain_independent_access_12_1()');
/** Order terms as 12.0/12.1 recorded them: no own marker and no access row. */
const olderTerms = (terms: string) => `(SELECT coalesce(jsonb_object_agg(k.key, k.value - 'own' - 'accessId'), '{}') FROM jsonb_each(${terms}) k)`;

/**
 * The buyer's data on 12.1, kept beside the shared tables (which refuse the older shapes): copies in
 * pg_temp.payment_transactions and pg_temp.user_product_access, written through the 12.0/12.1 trigger that kept
 * independent grants and the real audit trigger, so audit_log holds every 12.1 write of the access, as 12.1 wrote it.
 * Rows that exist at this point are copied as they were before 12.0 (no independent grant, terms without marks).
 * Every later step happens on the shared tables first (12.2 code) and `as121` writes it to the copies.
 */
export function olderStart(user: string): string {
  return `CREATE TEMP TABLE payment_transactions ON COMMIT DROP AS SELECT * FROM public.payment_transactions WHERE user_id='${user}';
    UPDATE pg_temp.payment_transactions SET access_terms=${olderTerms('access_terms')};
    CREATE TEMP TABLE user_product_access ON COMMIT DROP AS SELECT * FROM public.user_product_access WHERE user_id='${user}';
    UPDATE pg_temp.user_product_access SET independent_access=NULL;
    CREATE FUNCTION pg_temp.as_12_1_row() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.independent_access := NULL; RETURN NEW; END $$;
    CREATE TRIGGER a_as_12_1_row BEFORE INSERT ON pg_temp.user_product_access FOR EACH ROW EXECUTE FUNCTION pg_temp.as_12_1_row();
    ${triggersOf121('pg_temp.user_product_access')}`;
}
/** The 12.0/12.1 trigger that kept independent grants and the audit trigger, on a copy of user_product_access. */
export function triggersOf121(table: string): string {
  return `${olderGrantTrigger}
    CREATE TRIGGER z_retain_independent_access BEFORE INSERT OR UPDATE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION pg_temp.retain_independent_access_12_1();
    CREATE TRIGGER audit_user_product_access AFTER INSERT OR DELETE OR UPDATE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION public.audit_trigger_function();`;
}

/**
 * What 12.1 wrote for the step just made on the shared tables: `order` = a paid order granted or extended the access
 * (the version rises, the independent grant stays), `manual` = an administrator set the access end (also to the
 * same value), `added` = a grant without an order (a 100% coupon bump, a free or bundle claim) added its period.
 * New and revoked accesses are inserted and deleted as they are. `moment: false` keeps the next step in the same
 * transaction; otherwise the step gets its own time in audit_log, as each 12.1 transaction had.
 */
export function as121(user: string, step: 'order' | 'manual' | 'added', moment = true): string {
  return `SELECT set_config('sellf.grant_source','${step === 'manual' ? 'manual' : step === 'added' ? 'purchase' : ''}',true),
      set_config('sellf.paid_order','${step === 'order' ? '12.1-order' : ''}',true);
    DELETE FROM pg_temp.user_product_access c WHERE NOT EXISTS (SELECT 1 FROM public.user_product_access p WHERE p.id=c.id);
    INSERT INTO pg_temp.user_product_access SELECT * FROM public.user_product_access p WHERE p.user_id='${user}'
      AND NOT EXISTS (SELECT 1 FROM pg_temp.user_product_access c WHERE c.id=p.id);
    UPDATE pg_temp.user_product_access c SET access_expires_at=p.access_expires_at, access_granted_at=p.access_granted_at,
      access_duration_days=p.access_duration_days, version=p.version FROM public.user_product_access p
      WHERE c.id=p.id AND (${step === 'manual' ? 'true' : 'false'} OR (c.access_expires_at, c.access_granted_at, c.access_duration_days, c.version)
        IS DISTINCT FROM (p.access_expires_at, p.access_granted_at, p.access_duration_days, p.version));
    SELECT set_config('sellf.grant_source','',true), set_config('sellf.paid_order','',true);
    ${olderOrders(user)}
    ${moment ? "UPDATE public.audit_log SET performed_at=clock_timestamp() WHERE table_name='user_product_access' AND performed_at=now();" : ''}`;
}
/** The buyer's orders as 12.1 holds them: new orders and changed terms (a new grant raised grantVersion), every term without the 12.2 marks. */
function olderOrders(user: string): string {
  return `INSERT INTO pg_temp.payment_transactions SELECT * FROM public.payment_transactions p WHERE p.user_id='${user}'
      AND NOT EXISTS (SELECT 1 FROM pg_temp.payment_transactions o WHERE o.id=p.id);
    UPDATE pg_temp.payment_transactions SET access_terms=${olderTerms('access_terms')}
      WHERE EXISTS (SELECT 1 FROM jsonb_each(access_terms) k WHERE k.value ? 'own' OR k.value ? 'accessId');
    UPDATE pg_temp.payment_transactions o SET status=p.status, refunded_amount=p.refunded_amount, access_terms=o.access_terms || (
      SELECT coalesce(jsonb_object_agg(k.key, k.value - 'own' - 'accessId'), '{}') FROM jsonb_each(p.access_terms) k
      WHERE o.access_terms->k.key->'grantVersion' IS DISTINCT FROM k.value->'grantVersion')
      FROM public.payment_transactions p WHERE p.id=o.id;`;
}

/**
 * The upgrade: the migration statements run on the copies, and the migrated access terms and independent grants are
 * written back to the shared tables, without recomputing or announcing anything, as the migration does.
 */
export function upgrade(user: string): string {
  return `${olderOrders(user)}
    ${olderAccessData.replace(/public\.(payment_transactions|user_product_access)\b/g, 'pg_temp.$1')}
    SELECT set_config('sellf.access_recompute', 'on', true), set_config('sellf.import_batch', '1', true);
    UPDATE public.payment_transactions t SET access_terms=o.access_terms FROM pg_temp.payment_transactions o
      WHERE t.id=o.id AND t.access_terms IS DISTINCT FROM o.access_terms;
    UPDATE public.user_product_access a SET independent_access=o.independent_access FROM pg_temp.user_product_access o
      WHERE a.id=o.id AND a.independent_access IS DISTINCT FROM o.independent_access;
    SELECT set_config('sellf.access_recompute', '', true), set_config('sellf.import_batch', '', true);
    DROP TABLE pg_temp.payment_transactions, pg_temp.user_product_access;`;
}

/**
 * Older data written by hand on the copies (`write`, e.g. a 12.0 backfilled term), then the upgrade; for shapes no
 * 12.2 step makes. Rows and orders already there are 12.1 data as olderStart takes them.
 */
export function olderData(user: string, write: string): string {
  return `${olderStart(user)}\n${write}\n${upgrade(user)}`;
}

/** The body of the one access rule, to check it holds no branch for data of an earlier release. */
export const accessEntitledEndSource = between(migration, 'CREATE FUNCTION public.access_entitled_end(', 'REVOKE EXECUTE ON FUNCTION public.access_entitled_end');
