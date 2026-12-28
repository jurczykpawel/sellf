/** A bank inquiry (Stripe `warning_*`): closing it gives everything back, becoming a lost chargeback does not. */
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

const product = 'e4500000-0000-4000-a000-000000000001';
const buyer = 'e4500000-0000-4000-a000-000000000002';
const tx = 'e4500000-0000-4000-a000-000000000003';
const inquiry = 'dp_w450_inquiry';
const chargeback = 'dp_w450_chargeback';
const closing = ['won', 'lost', 'warning_closed'];
const dispute = (status: string, id = inquiry) =>
  `SELECT public.apply_payment_dispute('${tx}','${id}','${status}',${closing.includes(status)},'fraudulent',4000,'pln',now());`;
const assert = (condition: string, message: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;
const access = `SELECT 1 FROM public.user_product_access WHERE user_id='${buyer}' AND product_id='${product}'`;
const active = assert(`EXISTS(${access} AND access_expires_at=now()+interval '30 days')`, 'Access must have its original end');
const suspended = assert(`EXISTS(${access} AND access_expires_at<=now())`, 'Access must be suspended');
const order = (status: string) => assert(`(SELECT status='${status}' FROM public.payment_transactions WHERE id='${tx}')`, `Order must be ${status}`);
const license = `INSERT INTO public.issued_licenses(seller_id,product_id,user_id,order_id,kid,license_key)
  VALUES('${buyer}','${product}','${buyer}','${tx}','w450-kid','w450-token');`;
const licenseRevokedBy = (id: string | null) => assert(`(SELECT ${id ? `revoked_at IS NOT NULL AND revoked_by_dispute_id='${id}'` : 'revoked_at IS NULL'}
  FROM public.issued_licenses WHERE order_id='${tx}')`, `License owner must be ${id ?? 'nobody'}`);

function run(body: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-X', '-At', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
    input: `BEGIN; SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO public.products(id,name,slug,price,currency,auto_grant_duration_days) VALUES('${product}','Inquiry','w450-inquiry',40,'PLN',30);
    INSERT INTO auth.users(id,email) VALUES('${buyer}','w450-inquiry@example.com');
    INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status)
      VALUES('${tx}','${product}','${buyer}','w450-inquiry@example.com','pi_w450_inquiry',4000,'PLN','completed');
    SELECT public.grant_product_and_bundle_components('${buyer}','${product}',NULL,'${tx}');
    ${body} ROLLBACK;`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  });
}

it('gives back the order, the access and the license when the inquiry closes, once', () => {
  expect(() => run(`${license}${dispute('warning_needs_response')}${suspended}${order('disputed')}${licenseRevokedBy(inquiry)}
    ${dispute('warning_under_review')}${suspended}
    ${dispute('warning_closed')}${active}${order('completed')}${licenseRevokedBy(null)}
    ${assert(`(SELECT payload->'dispute' @> '{"status":"warning_closed","accessRevoked":false,"accessRestored":true,"licenseRestored":true}'
      FROM public.payment_disputes WHERE stripe_dispute_id='${inquiry}')`, 'Receiver must learn what returned')}
    CREATE TEMP TABLE seen AS SELECT count(*) AS n FROM public.business_events WHERE product_id='${product}';
    ${dispute('warning_closed')}${dispute('warning_needs_response')}${dispute('warning_under_review')}
    ${active}${order('completed')}${licenseRevokedBy(null)}
    ${assert(`(SELECT count(*) FROM public.business_events WHERE product_id='${product}')=(SELECT n FROM seen)`, 'Repeated and late events must announce nothing')}`)).not.toThrow();
});
it('takes the access away when the inquiry becomes a chargeback that is lost', () => {
  expect(() => run(`${license}${dispute('warning_needs_response')}${dispute('needs_response')}${suspended}${order('disputed')}
    ${dispute('lost')}${suspended}${order('disputed')}${licenseRevokedBy(inquiry)}`)).not.toThrow();
});
it('keeps the access suspended while another dispute of the same order is open', () => {
  expect(() => run(`${license}${dispute('warning_needs_response')}${dispute('needs_response', chargeback)}
    ${dispute('warning_closed')}${suspended}${licenseRevokedBy(inquiry)}
    ${dispute('lost', chargeback)}${suspended}${order('disputed')}${licenseRevokedBy(inquiry)}`)).not.toThrow();
});
it.each(['needs_response', 'lost'])('suspends access and license again when a closed inquiry comes back as %s', (status) => {
  expect(() => run(`${license}${dispute('warning_needs_response')}${dispute('warning_closed')}${active}
    ${dispute('warning_needs_response')}${dispute('warning_under_review')}${active}${order('completed')}
    ${dispute(status)}${suspended}${order('disputed')}${licenseRevokedBy(inquiry)}
    ${dispute('warning_needs_response')}${dispute('warning_closed')}${suspended}${order('disputed')}${licenseRevokedBy(inquiry)}`)).not.toThrow();
});
it('gives everything back when the chargeback that followed a closed inquiry is won', () => {
  expect(() => run(`${license}${dispute('warning_needs_response')}${dispute('warning_closed')}${dispute('needs_response')}${suspended}
    ${dispute('won')}${active}${order('completed')}${licenseRevokedBy(null)}`)).not.toThrow();
});
it('does not let a closed inquiry hold back a later dispute of the order that is won', () => {
  expect(() => run(`${dispute('warning_needs_response')}${dispute('warning_closed')}
    ${dispute('needs_response', chargeback)}${suspended}${license}${licenseRevokedBy(chargeback)}
    ${dispute('won', chargeback)}${active}${order('completed')}${licenseRevokedBy(null)}`)).not.toThrow();
});
it('returns an order partly refunded during the inquiry as partially refunded, with its access', () => {
  expect(() => run(`${license}${dispute('warning_needs_response')}
    UPDATE public.payment_transactions SET refunded_amount=1000 WHERE id='${tx}';
    ${dispute('warning_closed')}${active}${order('partially_refunded')}${licenseRevokedBy(null)}`)).not.toThrow();
});
it('gives nothing back when the seller refunded the whole payment to settle the inquiry', () => {
  expect(() => run(`${license}${dispute('warning_needs_response')}
    UPDATE public.payment_transactions SET status='refunded',refunded_amount=4000 WHERE id='${tx}';
    SELECT public.revoke_order_product_access('${tx}','${buyer}','${product}');
    ${dispute('warning_closed')}${order('refunded')}
    ${assert(`NOT EXISTS(${access} AND access_expires_at>now())`, 'A refunded order gives no access')}
    ${assert(`(SELECT revoked_at IS NOT NULL FROM public.issued_licenses WHERE order_id='${tx}')`, 'A refunded order has no license')}`)).not.toThrow();
});
it('does not refuse to restore an order after a failed full refund because of its closed inquiry', () => {
  expect(() => run(`${dispute('warning_needs_response')}${dispute('warning_closed')}
    UPDATE public.payment_transactions SET refund_id='re_w450',refund_status='failed' WHERE id='${tx}';
    INSERT INTO public.payment_refunds(stripe_refund_id,transaction_id,amount,currency,status,created_at) VALUES('re_w450','${tx}',4000,'PLN','failed',now());
    ${assert(`public.restore_order_after_failed_refund('${tx}')->>'reason' IS NULL`, 'A closed inquiry is not an open dispute')}`)).not.toThrow();
});
it('asks in one place whether a dispute ended in favour of the seller', () => {
  expect(run(`SELECT 'compares:'||p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('public','private') AND p.prosrc ~ '(=|<>|!=)\\s*''won''';`).split('\n').filter(line => line.startsWith('compares:'))).toEqual([]);
});
