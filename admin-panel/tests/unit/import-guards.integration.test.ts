/**
 * An order imported from a previous shop (payment_provider 'import', paid outside Sellf) starts nothing
 * that mails the buyer, pays partners or offers the buyer a refund: Sellf only records it. A refund the
 * seller made outside Sellf is recorded without moving money and ends only the access that came with it.
 * Each case runs in a rolled-back transaction against the local stack.
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W414: import guards)
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

const ids = {
  product: 'e4140000-0000-4000-a000-000000000001',
  standalone: 'e4140000-0000-4000-a000-000000000002',
  buyer: 'e4140000-0000-4000-a000-000000000003',
  admin: 'e4140000-0000-4000-a000-000000000004',
  batch: 'e4140000-0000-4000-a000-000000000005',
  tx: 'e4140000-0000-4000-a000-000000000006',
  orderAccess: 'e4140000-0000-4000-a000-000000000007',
  standaloneAccess: 'e4140000-0000-4000-a000-000000000008',
  transfer: 'e4140000-0000-4000-a000-000000000009',
};
/** Seeded co-creator membership (supabase/seed.sql, W220). */
const creatorMember = 'af000000-0000-4000-a000-000000000020';
/** Seeded import (supabase/seed.sql: Woo #4512). */
const seededImport = 'e4120000-0000-4000-a000-000000000002';
const actor = `'{"type":"user","id":"${ids.admin}"}'::jsonb`;
const participantsLater = `'{"modules":[{"id":"participants","required":true,"allow_later":true}]}'::jsonb`;

/**
 * Buyer, admin, a refundable product with a co-creator and a participants step, and an imported paid order of it,
 * in the shapes the import writes (its order term and an imported standalone access, built by the same constructors).
 */
const fixture = `
  INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${ids.buyer}','w414-buyer@example.com',now()),
    ('${ids.admin}','w414-admin@example.com',now());
  INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}') ON CONFLICT DO NOTHING;
  INSERT INTO public.products(id,name,slug,price,currency,is_refundable,refund_period_days,checkout_profile)
    VALUES('${ids.product}','Imported course','w414-imported-course',199,'PLN',true,30,${participantsLater}),
      ('${ids.standalone}','Imported recording','w414-imported-recording',49,'PLN',true,30,NULL);
  INSERT INTO public.affiliate_cocreator_rules(product_id,revision,member_id,percentage_bps)
    VALUES('${ids.product}',1,'${creatorMember}',1000);
  INSERT INTO public.import_batches(id,source_system,status,created_by) VALUES('${ids.batch}','w414test','open','${ids.admin}');
  INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,
      pricing_snapshot_version,paid_at,created_at,fulfillment_pending,source_system,source_ref,source_gateway,import_batch_id,access_terms)
    VALUES('${ids.tx}','${ids.product}','${ids.buyer}','w414-buyer@example.com',19900,'PLN','completed','import',1,
      now()-interval '3 days',now()-interval '3 days',false,'w414test','w414-order-1','Tpay','${ids.batch}',
      jsonb_build_object('${ids.buyer}:${ids.product}', public.access_order_term(now()-interval '3 days',NULL,1,NULL,'${ids.orderAccess}')));
  INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
    VALUES('${ids.tx}','${ids.product}','main_product',1,199,199,'PLN','Imported course');
  INSERT INTO public.user_product_access(id,user_id,product_id,access_granted_at,grant_source)
    VALUES('${ids.orderAccess}','${ids.buyer}','${ids.product}',now()-interval '3 days','import');
  INSERT INTO public.user_product_access(id,user_id,product_id,access_granted_at,grant_source,independent_access)
    VALUES('${ids.standaloneAccess}','${ids.buyer}','${ids.standalone}',now()-interval '3 days','import',
      public.access_independent_grant('add',now()-interval '3 days',NULL,1));`;

function run(body: string, withFixture = true): string {
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    ${withFixture ? fixture : ''}
    ${body}
    ROLLBACK;`;
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

const assert = (condition: string, message: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;
const refund = (amount: number | 'NULL', tag: string) =>
  `SELECT public.record_transfer_refund('${ids.tx}','${ids.admin}',${actor},'admin','${tag}',${amount},NULL,'Returned outside Sellf',p_has_slot=>true);`;
const tx = (column: string) => `(SELECT ${column} FROM public.payment_transactions WHERE id='${ids.tx}')`;
const accessExists = (id: string) => `EXISTS(SELECT 1 FROM public.user_product_access WHERE id='${id}')`;
const affiliateWork = `(SELECT count(*) FROM public.affiliate_work WHERE payment_id='${ids.tx}')`;
/** Marks every due expiry (the shared database may hold more than one batch of them). */
const captureAllExpired = `DO $capture$ BEGIN FOR i IN 1..100 LOOP EXIT WHEN public.capture_expired_access() = 0; END LOOP; END $capture$;`;
const expiredEvents = (id: string) =>
  `(SELECT count(*) FROM public.business_events WHERE event_type='access.expired' AND deduplication_key LIKE 'access.expired:${id}:%')`;

describe('orders imported from a previous shop', () => {
  it('records a refund made outside Sellf and ends only the access that came with the order', () => {
    const out = run(`${refund('NULL', 'w414-full')}
      ${assert(`${tx('status')}='refunded' AND ${tx('refunded_amount')}=19900 AND ${tx('refunded_by')}='${ids.admin}'`, 'The refund must be recorded in full')}
      ${assert(`(SELECT count(*) FROM public.transfer_refunds WHERE transaction_id='${ids.tx}')=1`, 'One recorded refund')}
      ${assert(`NOT ${accessExists(ids.orderAccess)}`, 'A full refund must end the access the order granted')}
      ${assert(accessExists(ids.standaloneAccess), 'Access granted on its own must stay')}`);
    expect(out).toMatch(/"success": ?true/);
  });

  it('keeps access the administrator set by hand when the order is refunded', () => {
    expect(() => run(`SELECT count(*) FROM public.mutate_access('update','${ids.buyer}',NULL,'${ids.orderAccess}','{"access_expires_at":null}',${actor});
      ${assert(`(SELECT independent_access->>'kind'='set' FROM public.user_product_access WHERE id='${ids.orderAccess}')`, 'A manual change is an administrator deadline')}
      ${refund('NULL', 'w414-independent')}
      ${assert(`${tx('status')}='refunded'`, 'The refund must be recorded')}
      ${assert(accessExists(ids.orderAccess), 'Access held on its own must survive the refund of the order')}`)).not.toThrow();
  });

  it('keeps the access on a partial refund', () => {
    expect(() => run(`${refund(5000, 'w414-partial')}
      ${assert(`${tx('status')}='partially_refunded' AND ${tx('refunded_amount')}=5000`, 'Partial refund')}
      ${assert(accessExists(ids.orderAccess), 'A partial refund keeps the access')}`)).not.toThrow();
  });

  it('does not let the buyer ask for a refund, even when the product is refundable', () => {
    const out = run(`SELECT public.check_refund_eligibility('${ids.tx}');
      ${assert(`(SELECT bool_and(refund_policy_is_refundable IS FALSE) FROM public.payment_line_items WHERE transaction_id='${ids.tx}')`,
        'Imported lines must not offer a refund to the buyer')}
      ${assert(`${tx('refund_policy_is_refundable')} IS FALSE`, 'An imported order must not offer a refund to the buyer')}`);
    const eligibility = JSON.parse(out.split('\n').find(line => line.startsWith('{"eligible"') || line.startsWith('{"reason"')) ?? '{}');
    expect(eligibility).toMatchObject({ eligible: false });
  });

  it('accrues no partner or co-creator commission, also after a recorded refund', () => {
    expect(() => run(`${assert(`${affiliateWork}=0`, 'An imported order must not be queued for commissions')}
      ${refund('NULL', 'w414-affiliate')}
      ${assert(`${affiliateWork}=0`, 'A recorded refund of an imported order must not be queued for commissions')}`)).not.toThrow();
  });

  it('still queues a co-creator commission for an order paid in Sellf', () => {
    expect(() => run(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,
        pricing_snapshot_version,paid_at,fulfillment_pending)
      VALUES('${ids.transfer}','${ids.product}','${ids.buyer}','w414-buyer@example.com',19900,'PLN','completed','bank_transfer',1,now(),false);
      INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
        VALUES('${ids.transfer}','${ids.product}','main_product',1,199,199,'PLN','Imported course');
      ${assert(`(SELECT count(*) FROM public.affiliate_work WHERE payment_id='${ids.transfer}')=1`, 'A paid order must be queued for commissions')}`)).not.toThrow();
  });

  it('never asks the buyer of an imported order for participant details', () => {
    expect(() => run(`${assert(`NOT EXISTS(SELECT 1 FROM public.list_participants_reminders_due(now()+interval '2 days',500) r WHERE r.id='${ids.tx}')`,
      'An imported order must not be reminded about participants')}`)).not.toThrow();
  });

  it('records no purchase attribution for an imported order, on insert or on a later status change', () => {
    expect(() => run(`${assert(`NOT EXISTS(SELECT 1 FROM public.purchase_attribution WHERE transaction_id='${ids.tx}')`, 'No attribution on insert')}
      ${refund('NULL', 'w414-attribution')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.purchase_attribution WHERE transaction_id='${ids.tx}')`, 'No attribution after a status change')}`)).not.toThrow();
  });

  it('does not announce as expired today an imported access that ended in the past', () => {
    expect(() => run(`DELETE FROM public.user_product_access WHERE id='${ids.standaloneAccess}';
      INSERT INTO public.user_product_access(id,user_id,product_id,access_granted_at,access_expires_at,grant_source)
        VALUES('${ids.standaloneAccess}','${ids.buyer}','${ids.standalone}',now()-interval '60 days',now()-interval '30 days','import');
      ${captureAllExpired}
      ${assert(`${expiredEvents(ids.standaloneAccess)}=0`, 'A past end must not be announced again')}`)).not.toThrow();
  });

  it('announces an imported access ending later only once its end has passed', () => {
    expect(() => run(`DELETE FROM public.user_product_access WHERE id='${ids.standaloneAccess}';
      INSERT INTO public.user_product_access(id,user_id,product_id,access_granted_at,access_expires_at,grant_source)
        VALUES('${ids.standaloneAccess}','${ids.buyer}','${ids.standalone}',now()-interval '29 days',now()+interval '1 day','import');
      ${captureAllExpired}
      ${assert(`${expiredEvents(ids.standaloneAccess)}=0`, 'An access ending tomorrow is not expired yet')}
      UPDATE public.user_product_access SET access_expires_at=now()-interval '1 minute' WHERE id='${ids.standaloneAccess}';
      ${captureAllExpired}
      ${assert(`${expiredEvents(ids.standaloneAccess)}=1`, 'After its end the access is announced as expired once')}`)).not.toThrow();
  });

  it('keeps the seeded import out of the purchase attribution', () => {
    expect(() => run(`${assert(`EXISTS(SELECT 1 FROM public.payment_transactions WHERE id='${seededImport}' AND payment_provider='import')`, 'Seeded import missing')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.purchase_attribution WHERE transaction_id='${seededImport}')`, 'The seeded import must have no attribution')}`, false)).not.toThrow();
  });
});
