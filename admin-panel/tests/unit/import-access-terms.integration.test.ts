/**
 * Access a history import writes is a source of the one access rule like a purchase made in Sellf: an imported
 * order's access is its own period, an imported standalone access an added period. A later purchase made in
 * Sellf and its refund or dispute take away only that purchase's period. Everything is written through the real
 * import RPC (import_history_items). Each case runs in a rolled-back transaction against the local stack.
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W415: import RPC, W425: access terms)
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

const ids = {
  admin: 'e4250000-0000-4000-a000-0000000000f1',
  buyer: 'e4250000-0000-4000-a000-0000000000f2',
  course: 'e4250000-0000-4000-a000-0000000000f3',
  batch: 'e4250000-0000-4000-a000-0000000000f4',
  a: 'e4250000-0000-4000-a000-0000000000fa',
  b: 'e4250000-0000-4000-a000-0000000000fb',
};
const source = 'w425ftest';
const email = 'w425f-buyer@example.com';
const slug = 'w425f-course';

const fixture = `
  INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${ids.admin}','w425f-admin@example.com',now()),('${ids.buyer}','${email}',now());
  INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}') ON CONFLICT DO NOTHING;
  INSERT INTO public.products(id,name,slug,price,currency,auto_grant_duration_days,allow_repeat_purchase)
    VALUES('${ids.course}','W425f course','${slug}',40,'PLN',30,true);
  INSERT INTO public.import_batches(id,source_system,status,created_by) VALUES('${ids.batch}','${source}','open','${ids.admin}');`;

function run(body: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], {
    input: `BEGIN; SET LOCAL request.jwt.claims='{"role":"service_role"}'; ${fixture} ${body} ROLLBACK;`,
    encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  });
}

const assert = (condition: string, message: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;
const access = `SELECT * FROM public.user_product_access WHERE user_id='${ids.buyer}' AND product_id='${ids.course}'`;
const expiresIn = (days: number | null) => assert(`EXISTS(${access} AND ${days === null
  ? 'access_expires_at IS NULL' : `access_expires_at=now()+interval '${days} days'`})`, `Access must end in ${days ?? 'never'} days`);
const imported = (sql: string) => assert(`(${sql}->'counts'->>'created')::int=1`, 'The import must create the item');

/** A paid order of the previous shop with 30 days of access from now, through the import RPC. */
const importedOrder = imported(`public.import_history_items('${ids.batch}', jsonb_build_array(jsonb_build_object(
  'kind','order','ref','o-1','email','${email}','placed_at',now(),'paid_at',now(),'currency','PLN','total',4000,'status','paid',
  'lines',jsonb_build_array(jsonb_build_object('product','${slug}','quantity',1,'unit_price',4000)),
  'access',jsonb_build_array(jsonb_build_object('product','${slug}','granted_at',now(),'expires_at',now()+interval '30 days')))))`);
/** Access the previous shop granted without an order and without an end, through the import RPC. */
const importedPermanentAccess = imported(`public.import_history_items('${ids.batch}', jsonb_build_array(jsonb_build_object(
  'kind','access','ref','acc-1','email','${email}','product','${slug}','granted_at',now())))`);

/** A purchase made in Sellf after the import: 30 days (the product's period). */
const buy = (id: string) => `INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status,metadata)
    VALUES('${id}','${ids.course}','${ids.buyer}','${email}','cs_${id.replaceAll('-', '')}',4000,'PLN','completed','{}');
  SELECT public.grant_product_and_bundle_components('${ids.buyer}','${ids.course}',NULL,'${id}');`;
const refund = (id: string) => `UPDATE public.payment_transactions SET status='refunded',refunded_amount=4000 WHERE id='${id}';
  SELECT public.revoke_order_product_access('${id}','${ids.buyer}','${ids.course}');`;
const dispute = (id: string, status: 'needs_response' | 'lost') =>
  `SELECT public.apply_payment_dispute('${id}','dp_w425f_${id.slice(-2)}','${status}',${status === 'lost'},'fraudulent',4000,'pln',now());`;

describe('access written by a history import', () => {
  it('an imported 30-day order keeps its 30 days after a later purchase is refunded @J34', () => {
    expect(() => run(`${importedOrder}${buy(ids.a)}${expiresIn(60)}${refund(ids.a)}${expiresIn(30)}`)).not.toThrow();
  });

  it('an imported 30-day order keeps its 30 days, not paused, after a later purchase loses a dispute @J34', () => {
    expect(() => run(`${importedOrder}${buy(ids.a)}${dispute(ids.a, 'needs_response')}${expiresIn(30)}
      ${dispute(ids.a, 'lost')}${expiresIn(30)}`)).not.toThrow();
  });

  it('an imported 30-day order and two purchases keep 60 days after the second purchase is refunded @J34', () => {
    expect(() => run(`${importedOrder}${buy(ids.a)}${buy(ids.b)}${expiresIn(90)}${refund(ids.b)}${expiresIn(60)}`)).not.toThrow();
  });

  it('an imported access without an end stays without an end after a later purchase is refunded @J34', () => {
    expect(() => run(`${importedPermanentAccess}${expiresIn(null)}${buy(ids.a)}${refund(ids.a)}${expiresIn(null)}`)).not.toThrow();
  });

  it('an imported order and an imported access are stored in the shapes the access rule reads', () => {
    expect(() => run(`${importedOrder}
      ${assert(`(SELECT (t.access_terms->'${ids.buyer}:${ids.course}'->>'own')::boolean FROM public.payment_transactions t
        WHERE t.source_system='${source}' AND t.source_ref='o-1')`, 'An imported order term is the order own period')}
      DELETE FROM public.user_product_access WHERE user_id='${ids.buyer}';
      ${importedPermanentAccess}
      ${assert(`EXISTS(${access} AND independent_access->>'kind'='add' AND independent_access->>'expiresAt' IS NULL
        AND (independent_access->>'version')::int=version)`, 'An imported standalone access is an added period')}`)).not.toThrow();
  });
});
