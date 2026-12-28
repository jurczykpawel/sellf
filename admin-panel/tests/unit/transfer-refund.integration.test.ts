/**
 * Refund of an order paid by bank transfer: the seller sends the money back from the bank and confirms
 * the amount; Sellf records it like a Stripe refund (status, access, license, refund.issued, audit).
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (record_transfer_refund)
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

const ids = {
  product: 'e3890000-0000-4000-a000-000000000001',
  buyer: 'e3890000-0000-4000-a000-000000000002',
  admin: 'e3890000-0000-4000-a000-000000000003',
  tx: 'e3890000-0000-4000-a000-000000000004',
  license: 'e3890000-0000-4000-a000-000000000005',
  request: 'e3890000-0000-4000-a000-000000000006',
  stripeTx: 'e3890000-0000-4000-a000-000000000007',
};
const actor = `'{"type":"user","id":"${ids.admin}"}'::jsonb`;

function run(body: string): string {
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${ids.buyer}','w389-buyer@example.com',now()),
      ('${ids.admin}','w389-admin@example.com',now());
    INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}') ON CONFLICT DO NOTHING;
    INSERT INTO public.products(id,name,slug,price,currency) VALUES('${ids.product}','Transfer','w389-transfer',50,'PLN');
    INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,pricing_snapshot_version,paid_at)
      VALUES('${ids.tx}','${ids.product}','${ids.buyer}','w389-buyer@example.com',5000,'PLN','completed','bank_transfer',1,now());
    SELECT set_config('sellf.paid_order','${ids.tx}',true);
    SELECT public.grant_product_and_bundle_components('${ids.buyer}','${ids.product}',NULL,'${ids.tx}');
    SELECT set_config('sellf.paid_order','',true);
    INSERT INTO public.issued_licenses(id,seller_id,original_seller_id,product_id,email,order_id,kid,license_key)
      VALUES('${ids.license}','${ids.admin}','${ids.admin}','${ids.product}','w389-buyer@example.com','${ids.tx}','kid-w389','e30.sig');
    ${body}
    ROLLBACK;`;
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

const refund = (amount: number, tag: string, extra = 'NULL,NULL,NULL') =>
  `SELECT public.record_transfer_refund('${ids.tx}','${ids.admin}',${actor},'admin','${tag}',${amount},${extra},p_has_slot=>true);`;
/** The record_transfer_refund results printed by psql, in call order. */
const rpcResults = (out: string) => out.split('\n').filter(line => /^\{.*"(refundId|error)"/.test(line)).map(line => JSON.parse(line));
const assert = (condition: string, message: string) => `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;
const hasAccess = `EXISTS(SELECT 1 FROM public.user_product_access WHERE user_id='${ids.buyer}' AND product_id='${ids.product}')`;
const tx = (column: string) => `(SELECT ${column} FROM public.payment_transactions WHERE id='${ids.tx}')`;

describe('refund of an order paid by bank transfer @J34', () => {
  it('records a full refund: status, access, license, refund.issued and the audit entry @J34', () => {
    expect(() => run(`${assert(hasAccess, 'Fixture must grant access')}
      ${refund(5000, 'k1', "NULL,'Returned by transfer',NULL")}
      ${assert(`${tx('status')}='refunded' AND ${tx('refunded_amount')}=5000 AND ${tx('refunded_by')}='${ids.admin}'`, 'Order must be refunded in full')}
      ${assert(`NOT ${hasAccess}`, 'A full refund must end the access')}
      ${assert(`EXISTS(SELECT 1 FROM public.issued_licenses WHERE id='${ids.license}' AND revoked_at IS NOT NULL AND revocation_reason='refund')`, 'The license must be revoked as refunded')}
      ${assert(`(SELECT count(*) FROM public.transfer_refunds WHERE transaction_id='${ids.tx}')=1`, 'One refund row')}
      ${assert(`EXISTS(SELECT 1 FROM public.business_events WHERE event_type='refund.issued' AND payload->>'transactionId'='${ids.tx}'
        AND (payload->'refund'->>'amount')::int=5000 AND (payload->'refund'->>'isFullRefund')::boolean
        AND payload->'actor'->>'id'='${ids.admin}')`, 'refund.issued must be queued with its actor')}
      ${assert(`EXISTS(SELECT 1 FROM public.audit_log WHERE performed_by='${ids.admin}' AND new_values->>'action'='transfer_refund_recorded'
        AND (new_values->>'amount')::int=5000)`, 'The audit entry must be written with the refund')}`)).not.toThrow();
  });

  it('keeps access on a partial refund and refunds the rest later @J34', () => {
    expect(() => run(`${refund(2000, 'k1')}
      ${assert(`${tx('status')}='partially_refunded' AND ${tx('refunded_amount')}=2000`, 'Partial refund')}
      ${assert(hasAccess, 'A partial refund keeps the access')}
      ${refund(3000, 'k2')}
      ${assert(`${tx('status')}='refunded' AND ${tx('refunded_amount')}=5000 AND NOT ${hasAccess}`, 'The rest refunds the order in full')}
      ${assert(`(SELECT count(*) FROM public.business_events WHERE event_type='refund.issued' AND payload->>'transactionId'='${ids.tx}')=2`, 'One event per refund')}`)).not.toThrow();
  });

  it('returns the recorded refund for a repeated request instead of a second refund @J34', () => {
    const out = run(`${refund(1000, 'same')}
      ${refund(1000, 'same')}
      ${refund(1500, 'same')}
      ${assert(`(SELECT count(*) FROM public.transfer_refunds WHERE transaction_id='${ids.tx}')=1 AND ${tx('refunded_amount')}=1000`, 'A repeat must not refund twice')}
      -- Within the window an untagged repeat is the same request; after it, a new one.
      ${refund(700, 'auto', '600,NULL,NULL')}
      ${refund(700, 'auto', '600,NULL,NULL')}
      ${assert(`${tx('refunded_amount')}=1700`, 'A repeat within the window must not refund twice')}
      UPDATE public.transfer_refunds SET created_at=now()-interval '11 minutes' WHERE request_tag='auto';
      ${refund(700, 'auto', '600,NULL,NULL')}
      ${assert(`${tx('refunded_amount')}=2400`, 'After the window the same request is a new refund')}`);
    const results = rpcResults(out);
    expect(results[1]).toMatchObject({ success: true, replayed: true, refundId: results[0].refundId });
    expect(results[2]).toMatchObject({ success: false, error: 'request_tag_reused' });
  });

  it('refunds the rest when no amount is given and returns that refund for a repeat @J34', () => {
    const out = run(`${refund(2000, 'part')}
      SELECT public.record_transfer_refund('${ids.tx}','${ids.admin}',${actor},'api','rest',p_has_slot=>true);
      SELECT public.record_transfer_refund('${ids.tx}','${ids.admin}',${actor},'api','rest',p_has_slot=>true);
      ${assert(`${tx('status')}='refunded' AND ${tx('refunded_amount')}=5000`, 'No amount refunds the rest')}
      ${assert(`(SELECT count(*) FROM public.transfer_refunds WHERE transaction_id='${ids.tx}')=2`, 'A repeat must not record another refund')}`);
    const [, rest, repeat] = rpcResults(out);
    expect(rest).toMatchObject({ success: true, replayed: false, amount: 3000 });
    expect(repeat).toMatchObject({ success: true, replayed: true, refundId: rest.refundId, amount: 3000 });
  });

  it('approves the refund request in the same transaction @J34', () => {
    expect(() => run(`INSERT INTO public.refund_requests(id,transaction_id,user_id,customer_email,product_id,status,requested_amount,currency)
        VALUES('${ids.request}','${ids.tx}','${ids.buyer}','w389-buyer@example.com','${ids.product}','pending',5000,'PLN');
      SELECT public.record_transfer_refund('${ids.tx}','${ids.admin}',${actor},'refund_request','r1',5000,NULL,'Sent','${ids.request}',p_has_slot=>true);
      ${assert(`(SELECT status='approved' AND admin_id='${ids.admin}' AND admin_response='Sent' FROM public.refund_requests WHERE id='${ids.request}')`, 'Request must be approved')}
      ${assert(`(SELECT refund_request_id FROM public.transfer_refunds WHERE transaction_id='${ids.tx}')='${ids.request}'`, 'Refund names its request')}`)).not.toThrow();
  });

  it('sends the reason chosen from the list in refund.issued and keeps the seller note with the order and the request', () => {
    expect(() => run(`INSERT INTO public.refund_requests(id,transaction_id,user_id,customer_email,product_id,status,requested_amount,currency)
        VALUES('${ids.request}','${ids.tx}','${ids.buyer}','w389-buyer@example.com','${ids.product}','pending',5000,'PLN');
      SELECT public.record_transfer_refund('${ids.tx}','${ids.admin}',${actor},'refund_request','r1',5000,NULL,'Sent back on Monday','${ids.request}','requested_by_customer',p_has_slot=>true);
      ${assert(`(SELECT payload->'refund'->>'reason' FROM public.business_events WHERE event_type='refund.issued' AND payload->>'transactionId'='${ids.tx}')='requested_by_customer'`, 'refund.issued must carry the listed reason')}
      ${assert(`(SELECT admin_response FROM public.refund_requests WHERE id='${ids.request}')='Sent back on Monday'`, 'The note answers the request')}
      ${assert(`${tx('refund_reason')}='Sent back on Monday'`, 'The note stays with the order')}
      ${assert(`EXISTS(SELECT 1 FROM public.audit_log WHERE new_values->>'action'='transfer_refund_recorded' AND new_values->>'note'='Sent back on Monday'
        AND new_values->>'refund_reason'='requested_by_customer')`, 'The audit entry keeps both')}`)).not.toThrow();
  });

  it('refuses a reason outside the list @J34', () => {
    expect(() => run(refund(1000, 'k1', "NULL,NULL,NULL,'Sent back on Monday'"))).toThrow(/Invalid transfer refund/);
  });

  it('refuses what is not a paid transfer order or exceeds the rest, without changes @J34', () => {
    const out = run(`
      INSERT INTO public.payment_transactions(id,product_id,customer_email,stripe_payment_intent_id,amount,currency,status,payment_provider,pricing_snapshot_version,settled_via)
        VALUES('${ids.stripeTx}','${ids.product}','w389-buyer@example.com','pi_w389',5000,'PLN','completed','bank_transfer',1,'stripe');
      SELECT public.record_transfer_refund('${ids.stripeTx}','${ids.admin}',${actor},'admin','x',100);
      ${refund(5001, 'x')}
      UPDATE public.payment_transactions SET status='awaiting_payment' WHERE id='${ids.tx}';
      ${refund(100, 'y')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.transfer_refunds WHERE transaction_id IN ('${ids.tx}','${ids.stripeTx}'))`, 'Nothing recorded')}`);
    const results = rpcResults(out);
    expect(results.map(result => result.error)).toEqual(['not_transfer', 'exceeds_remaining', 'not_refundable']);
  });

  it('is reserved for the service role @J34', () => {
    expect(() => run(`SET LOCAL ROLE authenticated;
      ${assert(`NOT has_function_privilege(current_user,'public.record_transfer_refund(uuid,uuid,jsonb,text,text,integer,integer,text,uuid,text,boolean,text,text)','EXECUTE')`, 'Unexpected privilege')}
      ${assert(`NOT has_table_privilege(current_user,'public.transfer_refunds','SELECT')`, 'Unexpected table privilege')}`)).not.toThrow();
  });
});
