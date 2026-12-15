/**
 * Refunding a group order ends the add-on access it gave its participants, but not the access a
 * participant also holds from an order of their own.
 *
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (release_participant_recordings)
 */
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const event = 'e4220003-0000-4000-a000-000000000001';
const recording = 'e4220003-0000-4000-a000-000000000002';
const participant = 'e4220003-0000-4000-a000-000000000003';
const group = 'e4220003-0000-4000-a000-000000000004';
const own = 'e4220003-0000-4000-a000-000000000005';
const email = 'w422-participant@example.com';
const access = `SELECT 1 FROM public.user_product_access WHERE user_id='${participant}' AND product_id='${recording}'`;
const assert = (condition: string, message: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;

function run(body: string): void {
  execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
    input: `BEGIN; SET LOCAL request.jwt.claims='{"role":"service_role"}';
      INSERT INTO public.products(id,name,slug,price,currency,auto_grant_duration_days) VALUES
        ('${event}','Group workshop','w422-group-workshop',100,'PLN',NULL),('${recording}','Workshop recording','w422-recording',20,'PLN',30);
      INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${participant}','${email}',now());
      INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,amount,currency,status)
        VALUES('${group}','${event}','w422-organizer@example.com','cs_w422_group',12000,'PLN','completed');
      INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,unit_price,total_price,currency)
        VALUES('${group}','${recording}','order_bump',20,20,'PLN');
      INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,session_id,transaction_id)
        VALUES('${email}','${recording}',0,NULL,'${group}');
      SELECT public.claim_guest_purchases_for_user('${participant}');
      ${body} ROLLBACK;`,
    encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  });
}

it('refunding the group order ends the participant add-on access from that order', () => {
  expect(() => run(`${assert(`EXISTS(${access})`, 'Participant must hold the recording')}
    UPDATE public.payment_transactions SET status='refunded',refunded_amount=amount WHERE id='${group}';
    ${assert(`NOT EXISTS(${access})`, 'Recording from the refunded group order must end')}`)).not.toThrow();
});

it('refunding the group order keeps the add-on the participant also bought themselves', () => {
  expect(() => run(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status)
      VALUES('${own}','${recording}','${participant}','${email}','cs_w422_own',2000,'PLN','completed');
    SELECT public.grant_product_and_bundle_components('${participant}','${recording}',NULL,'${own}');
    UPDATE public.payment_transactions SET status='refunded',refunded_amount=amount WHERE id='${group}';
    ${assert(`EXISTS(${access} AND access_expires_at>now()+interval '29 days')`, 'Recording bought separately must stay')}`)).not.toThrow();
});
