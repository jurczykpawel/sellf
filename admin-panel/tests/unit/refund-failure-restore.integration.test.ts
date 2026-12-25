/**
 * A full refund that Stripe later fails (card 4000000000005126: the refund reads succeeded, minutes
 * later refund.failed, charge.amount_refunded back to 0) gives the order back what the refund took:
 * the buyer's access with its original term, the guest claim, and the refund-revoked licenses.
 * A failed partial refund changes nothing, so a timed access is never extended.
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (restore_order_after_failed_refund)
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import failed from '../fixtures/stripe/refund_failed_current.json';
import { getTestDatabaseContainer } from '../helpers/database-container';

const ids = {
  timed: 'e3760000-0000-4000-a000-000000000001',
  bump: 'e3760000-0000-4000-a000-000000000002',
  buyer: 'e3760000-0000-4000-a000-000000000003',
  tx: 'e3760000-0000-4000-a000-000000000004',
  seller: 'e3760000-0000-4000-a000-000000000005',
  license: 'e3760000-0000-4000-a000-000000000006',
  guestTx: 'e3760000-0000-4000-a000-000000000007',
  claimant: 'e3760000-0000-4000-a000-000000000008',
};
const refundId = failed.id;
const amount = 5000;

function run(body: string): void {
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${ids.buyer}','w376-buyer@example.com',now()),
      ('${ids.seller}','w376-seller@example.com',now());
    INSERT INTO public.products(id,name,slug,price,currency,auto_grant_duration_days) VALUES
      ('${ids.timed}','Timed','w376-timed',40,'PLN',30),('${ids.bump}','Bump','w376-bump',10,'PLN',NULL);
    INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,paid_at,created_at)
      VALUES('${ids.tx}','${ids.timed}','${ids.buyer}','w376-buyer@example.com','cs_w376_user','pi_w376_user',${amount},'PLN','completed',now()-interval '10 days',now()-interval '10 days');
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
      VALUES('${ids.tx}','${ids.bump}','order_bump',1,10,10,'PLN','Bump');
    SELECT set_config('sellf.paid_order','${ids.tx}',true);
    SELECT public.grant_product_and_bundle_components('${ids.buyer}','${ids.timed}',NULL,'${ids.tx}');
    SELECT public.grant_product_access_service_role('${ids.buyer}','${ids.bump}');
    SELECT set_config('sellf.paid_order','',true);
    -- The order was bought 10 days ago: its 30-day term ends 20 days from now.
    UPDATE public.payment_transactions SET access_terms=jsonb_set(access_terms,'{${ids.buyer}:${ids.timed}}',
      access_terms->'${ids.buyer}:${ids.timed}'||jsonb_build_object('grantedAt',now()-interval '10 days','expiresAt',now()+interval '20 days'))
      WHERE id='${ids.tx}';
    -- Historical state, not an administrator's change: written as the recomputation writes it.
    SELECT set_config('sellf.access_recompute','on',true);
    UPDATE public.user_product_access SET access_expires_at=now()+interval '20 days' WHERE user_id='${ids.buyer}' AND product_id='${ids.timed}';
    SELECT set_config('sellf.access_recompute','',true);
    INSERT INTO public.issued_licenses(id,seller_id,original_seller_id,product_id,email,order_id,kid,license_key)
      VALUES('${ids.license}','${ids.seller}','${ids.seller}','${ids.timed}','w376-buyer@example.com','pi_w376_user','kid-w376','e30.sig');
    ${body}
    ROLLBACK;`;
  execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

/** What every refund path records for a full refund that Stripe accepted (webhook / API v1 / panel). */
const fullRefund = (tx: string, user: string | null, products: string[], session: string, order: string) => `
  UPDATE public.payment_transactions SET status='refunded',refunded_amount=amount,refund_id='${refundId}',refund_status='succeeded' WHERE id='${tx}';
  SELECT public.observe_payment_refund('${tx}','${refundId}',${amount},'PLN','succeeded');
  ${user ? products.map(p => `SELECT public.revoke_order_product_access('${tx}','${user}','${p}');`).join('\n')
    + `SELECT public.revoke_order_bundle_components('${tx}','${user}');` : ''}
  DELETE FROM public.guest_purchases WHERE transaction_id='${tx}' OR session_id='${session}';
  SELECT public.revoke_order_licenses('${products[0]}',ARRAY['${order}','${session}'],'refund');`;
/** refund.failed: Stripe returns the money to the balance and the charge reads amount_refunded 0. */
const refundFails = (tx: string) => `
  SELECT public.observe_payment_refund('${tx}','${refundId}',${amount},'PLN','failed');
  UPDATE public.payment_transactions SET status='completed',refunded_amount=0,refund_status='failed' WHERE id='${tx}';`;
const restore = (tx: string) => `SELECT public.restore_order_after_failed_refund('${tx}');`;
/** The delivery of a failed refund that a refund request approval made (Sellf metadata refund_request_id). */
const restoreFor = (tx: string, refund: string, request: string) =>
  `SELECT public.restore_order_after_failed_refund('${tx}', false, '${refund}', '${request}');`;
const requestA = 'e3760000-0000-4000-a000-000000000009';
const requestStatus = (id: string) => `(SELECT status FROM public.refund_requests WHERE id='${id}')`;
const assert = (condition: string, message: string) => `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;
const access = (user: string, product: string) => `(SELECT a FROM public.user_product_access a WHERE a.user_id='${user}' AND a.product_id='${product}')`;
const has = (user: string, product: string) => `EXISTS(SELECT 1 FROM public.user_product_access a WHERE a.user_id='${user}' AND a.product_id='${product}')`;

describe('refund that Stripe fails @J34', () => {
  it('restores the access with its original term and the refund-revoked license @J34', () => {
    expect(() => run(`${fullRefund(ids.tx, ids.buyer, [ids.timed, ids.bump], 'cs_w376_user', 'pi_w376_user')}
      ${assert(`NOT ${has(ids.buyer, ids.timed)} AND NOT ${has(ids.buyer, ids.bump)}`, 'Full refund must revoke the access')}
      ${refundFails(ids.tx)}
      ${restore(ids.tx)}
      ${assert(`abs(extract(epoch FROM ((${access(ids.buyer, ids.timed)}).access_expires_at-(now()+interval '20 days'))))<5`, 'Timed access must keep its original term, not start a new one')}
      ${assert(`${has(ids.buyer, ids.bump)} AND (${access(ids.buyer, ids.bump)}).access_expires_at IS NULL`, 'Permanent bump must be restored')}
      ${assert(`EXISTS(SELECT 1 FROM public.issued_licenses WHERE id='${ids.license}' AND revoked_at IS NULL AND revocation_reason IS NULL)`, 'Refund-revoked license must be restored')}
      ${assert(`EXISTS(SELECT 1 FROM public.business_events WHERE event_type='license.restored' AND product_id='${ids.timed}')`, 'Integrators must learn the license works again')}
      ${restore(ids.tx)}
      ${assert(`abs(extract(epoch FROM ((${access(ids.buyer, ids.timed)}).access_expires_at-(now()+interval '20 days'))))<5`, 'A repeated restore must not extend the term')}`)).not.toThrow();
  });

  it('gives a guest order its claim back and grants it to the confirmed account with that e-mail @J34', () => {
    expect(() => run(`
      INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${ids.claimant}','w376-guest@example.com',now());
      INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,paid_at)
        VALUES('${ids.guestTx}','${ids.bump}','w376-guest@example.com','cs_w376_guest','pi_w376_guest',${amount},'PLN','completed',now());
      INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,session_id,transaction_id)
        VALUES('w376-guest@example.com','${ids.bump}',${amount},'cs_w376_guest','${ids.guestTx}');
      ${fullRefund(ids.guestTx, null, [ids.bump], 'cs_w376_guest', 'pi_w376_guest')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.guest_purchases WHERE transaction_id='${ids.guestTx}')`, 'Full refund must remove the guest claim')}
      ${refundFails(ids.guestTx)}
      ${restore(ids.guestTx)}
      ${assert(`EXISTS(SELECT 1 FROM public.guest_purchases WHERE transaction_id='${ids.guestTx}' AND product_id='${ids.bump}')`, 'Guest claim must come back')}
      ${assert(has(ids.claimant, ids.bump), 'The confirmed account of the buyer must regain access')}`)).not.toThrow();
  });

  it('does nothing while the order is still refunded, under an open dispute, or after a failed partial refund @J34', () => {
    expect(() => run(`${fullRefund(ids.tx, ids.buyer, [ids.timed, ids.bump], 'cs_w376_user', 'pi_w376_user')}
      ${restore(ids.tx)}
      ${assert(`NOT ${has(ids.buyer, ids.timed)}`, 'A refunded order must stay revoked')}
      ${assert(`EXISTS(SELECT 1 FROM public.issued_licenses WHERE id='${ids.license}' AND revoked_at IS NOT NULL)`, 'A refunded order keeps its license revoked')}`)).not.toThrow();
    expect(() => run(`
      DELETE FROM public.user_product_access WHERE user_id='${ids.buyer}' AND product_id='${ids.bump}';
      SELECT public.observe_payment_refund('${ids.tx}','${refundId}',1000,'PLN','failed');
      UPDATE public.payment_transactions SET refund_id='${refundId}',refund_status='failed' WHERE id='${ids.tx}';
      ${restore(ids.tx)}
      ${assert(`NOT ${has(ids.buyer, ids.bump)}`, 'A failed partial refund must not re-grant access removed for another reason')}
      ${assert(`abs(extract(epoch FROM ((${access(ids.buyer, ids.timed)}).access_expires_at-(now()+interval '20 days'))))<5`, 'A failed partial refund must not extend the term')}`)).not.toThrow();
    expect(() => run(`${fullRefund(ids.tx, ids.buyer, [ids.timed, ids.bump], 'cs_w376_user', 'pi_w376_user')}
      ${refundFails(ids.tx)}
      INSERT INTO public.payment_disputes(stripe_dispute_id,transaction_id,status,previous_payment_status,suspended_at)
        VALUES('dp_w376','${ids.tx}','needs_response','completed',now());
      ${restore(ids.tx)}
      ${assert(`NOT ${has(ids.buyer, ids.timed)}`, 'An open dispute decides the access, not the failed refund')}`)).not.toThrow();
  });

  it('gives the order back once per failed refund and keeps a later manual revocation @J34', () => {
    expect(() => run(`${fullRefund(ids.tx, ids.buyer, [ids.timed, ids.bump], 'cs_w376_user', 'pi_w376_user')}
      ${refundFails(ids.tx)}
      ${restore(ids.tx)}
      ${assert(has(ids.buyer, ids.timed), 'The failed refund must give the access back')}
      -- The seller then removes the access by hand; Stripe redelivers the refund's failure.
      DELETE FROM public.user_product_access WHERE user_id='${ids.buyer}' AND product_id='${ids.timed}';
      ${restore(ids.tx)}
      ${assert(`NOT ${has(ids.buyer, ids.timed)}`, 'A redelivered failure must keep the later decision of the seller')}`)).not.toThrow();
  });

  it('gives the access back again when the full refund revoked it after the failure was restored @J34', () => {
    expect(() => run(`${fullRefund(ids.tx, ids.buyer, [ids.timed, ids.bump], 'cs_w376_user', 'pi_w376_user')}
      ${refundFails(ids.tx)}
      ${restore(ids.tx)}
      -- A concurrent delivery that read the refund as succeeded revokes after the restore, then re-checks.
      SELECT public.revoke_order_product_access('${ids.tx}','${ids.buyer}','${ids.timed}');
      SELECT public.restore_order_after_failed_refund('${ids.tx}', true);
      ${assert(has(ids.buyer, ids.timed), 'The re-check after its own revocation must restore the access')}`)).not.toThrow();
  });

  it('returns the request approved for the failed refund to pending, once @J34', () => {
    expect(() => run(`
      INSERT INTO public.refund_requests(id,transaction_id,user_id,customer_email,product_id,status,requested_amount,currency,admin_id,admin_response,processed_at,buyer_message)
        VALUES('${requestA}','${ids.tx}','${ids.buyer}','w376-buyer@example.com','${ids.timed}','approved',${amount},'PLN','${ids.seller}','OK',now(),'Sent');
      ${fullRefund(ids.tx, ids.buyer, [ids.timed, ids.bump], 'cs_w376_user', 'pi_w376_user')}
      ${restoreFor(ids.tx, refundId, requestA)}
      ${assert(`${requestStatus(requestA)}='approved'`, 'A refunded order keeps its approved request')}
      ${refundFails(ids.tx)}
      ${restoreFor(ids.tx, refundId, requestA)}
      ${assert(`(SELECT status='pending' AND processed_at IS NULL FROM public.refund_requests WHERE id='${requestA}')`, 'The request must await a new decision')}
      ${assert(`(SELECT buyer_message IS NULL FROM public.refund_requests WHERE id='${requestA}')`, 'The buyer must not read the old answer')}
      ${assert(`EXISTS(SELECT 1 FROM public.business_events WHERE event_type='refund.requested'
        AND payload->'refundRequest'->>'statusBefore'='approved' AND payload->'refundRequest'->>'id'='${requestA}')`, 'Integrators must learn the request is open again')}
      -- The seller approves it again; Stripe then redelivers the old failure.
      UPDATE public.refund_requests SET status='approved',admin_id='${ids.seller}',processed_at=now() WHERE id='${requestA}';
      ${restoreFor(ids.tx, refundId, requestA)}
      ${assert(`${requestStatus(requestA)}='approved'`, 'A redelivered failure must keep the renewed decision')}`)).not.toThrow();
  });

  it('reopens the request of a failed refund that is no longer the last refund of the order @J34', () => {
    // Request A: 1500 of 5000 refunded through Stripe; a later manual refund of 1000 succeeds;
    // then Stripe fails the request's refund. The order's last refund is the manual one.
    expect(() => run(`
      INSERT INTO public.refund_requests(id,transaction_id,user_id,customer_email,product_id,status,requested_amount,currency,admin_id,admin_response,processed_at)
        VALUES('${requestA}','${ids.tx}','${ids.buyer}','w376-buyer@example.com','${ids.timed}','approved',1500,'PLN','${ids.seller}','OK',now());
      SELECT public.observe_payment_refund('${ids.tx}','re_w393_request_a',1500,'PLN','succeeded');
      SELECT public.observe_payment_refund('${ids.tx}','re_w393_manual',1000,'PLN','succeeded');
      SELECT public.observe_payment_refund('${ids.tx}','re_w393_request_a',1500,'PLN','failed');
      UPDATE public.payment_transactions SET status='partially_refunded',refunded_amount=1000,refund_id='re_w393_manual',refund_status='succeeded' WHERE id='${ids.tx}';
      ${restoreFor(ids.tx, 're_w393_request_a', requestA)}
      ${assert(`${requestStatus(requestA)}='pending'`, 'The request of the failed refund must await a new decision')}
      UPDATE public.refund_requests SET status='approved',admin_id='${ids.seller}',processed_at=now() WHERE id='${requestA}';
      ${restoreFor(ids.tx, 're_w393_request_a', requestA)}
      ${assert(`${requestStatus(requestA)}='approved'`, 'A redelivered failure must keep the renewed decision')}
      ${restoreFor(ids.tx, 're_w393_manual', requestA)}
      ${assert(`${requestStatus(requestA)}='approved'`, 'A refund that did not fail reopens nothing')}`)).not.toThrow();
  });

  it('keeps a request whose money already came back when a later manual refund fails @J34', () => {
    // Request A: 30 of 100 refunded and settled. A manual refund of the remaining 70 then fails.
    expect(() => run(`
      INSERT INTO public.refund_requests(id,transaction_id,user_id,customer_email,product_id,status,requested_amount,currency,admin_id,admin_response,processed_at)
        VALUES('${requestA}','${ids.tx}','${ids.buyer}','w376-buyer@example.com','${ids.timed}','approved',1500,'PLN','${ids.seller}','OK',now());
      UPDATE public.payment_transactions SET status='partially_refunded',refunded_amount=1500,refund_id='re_w389_request_a',refund_status='succeeded' WHERE id='${ids.tx}';
      SELECT public.observe_payment_refund('${ids.tx}','re_w389_request_a',1500,'PLN','succeeded');
      UPDATE public.payment_transactions SET status='refunded',refunded_amount=${amount},refund_id='re_w389_manual',refund_status='succeeded' WHERE id='${ids.tx}';
      SELECT public.observe_payment_refund('${ids.tx}','re_w389_manual',3500,'PLN','succeeded');
      SELECT public.observe_payment_refund('${ids.tx}','re_w389_manual',3500,'PLN','failed');
      UPDATE public.payment_transactions SET status='partially_refunded',refunded_amount=1500,refund_status='failed' WHERE id='${ids.tx}';
      ${restore(ids.tx)}
      ${restore(ids.tx)}
      ${assert(`${requestStatus(requestA)}='approved'`, 'A settled request must stay approved')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.business_events WHERE event_type='refund.requested' AND payload->'refundRequest'->>'id'='${requestA}')`, 'No request may be announced as open again')}`)).not.toThrow();
  });

  it('is reserved for the service role @J34', () => {
    expect(() => run(`SET LOCAL ROLE authenticated;
      ${assert(`NOT has_function_privilege(current_user,'public.restore_order_after_failed_refund(uuid,boolean,text,uuid)','EXECUTE')`, 'Unexpected restore privilege')}`)).not.toThrow();
  });
});
