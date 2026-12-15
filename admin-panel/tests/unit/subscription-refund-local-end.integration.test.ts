/**
 * A full refund ends the local subscription row by itself, whatever Stripe answers afterwards
 * (e.g. Stripe no longer has the subscription, so no customer.subscription.deleted ever arrives).
 *
 * @see supabase/migrations/20261118000000_release_2026_12_0.sql (end_refunded_subscription)
 * @see src/lib/services/subscription-refund-cancel.ts
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

const product = 'a4220001-0000-4000-a000-000000000001';
const buyer = 'a4220001-0000-4000-a000-000000000002';
const subscription = 'a4220001-0000-4000-a000-000000000003';
const tx = 'a4220001-0000-4000-a000-000000000004';
const grant = 'a4220001-0000-4000-a000-000000000005';

function run(body: string): void {
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO public.products(id,name,slug,price,currency) VALUES('${product}','Refunded plan','w422-refunded-plan',10,'PLN');
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${buyer}','w422-refunded-plan@example.com',now());
    INSERT INTO public.subscriptions(id,user_id,product_id,stripe_customer_id,stripe_subscription_id,status,current_period_end)
      VALUES('${subscription}','${buyer}','${product}','cus_w422','sub_w422_gone','active',now()+interval '30 days');
    INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,stripe_payment_intent_id,stripe_invoice_id,amount,currency,status,subscription_id)
      VALUES('${tx}','${product}','${buyer}','w422-refunded-plan@example.com','pi_w422_sub','pi_w422_sub','in_w422_sub',1000,'PLN','completed','${subscription}');
    INSERT INTO public.user_product_access(id,user_id,product_id,access_expires_at,subscription_id,grant_source)
      VALUES('${grant}','${buyer}','${product}',now()+interval '30 days','${subscription}','subscription');
    ${body}
    ROLLBACK;`;
  execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}
const assert = (condition: string, message: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;

describe('full refund of a subscription payment', () => {
  it('ends the subscription row, its access and no longer blocks a permanent delete', () => {
    expect(() => run(`
      ${assert(`EXISTS(SELECT 1 FROM public.user_product_access WHERE id='${grant}')`, 'Fixture access must exist')}
      UPDATE public.payment_transactions SET status='refunded',refunded_amount=amount,refunded_at=now() WHERE id='${tx}';
      ${assert(`(SELECT status='canceled' AND canceled_at IS NOT NULL FROM public.subscriptions WHERE id='${subscription}')`, 'Subscription row must end')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.user_product_access WHERE id='${grant}')`, 'Subscription access must end')}
      ${assert(`EXISTS(SELECT 1 FROM public.business_events WHERE product_id='${product}' AND event_type='access.revoked')`, 'Receivers must hear the access ended')}
      ${assert(`(SELECT (public.product_deletion_impact('${product}')->>'activeSubscriptions')::int=0)`, 'Ended subscription must not block deletion')}
      UPDATE public.subscriptions SET status='active' WHERE id='${subscription}';
      ${assert(`(SELECT status='canceled' FROM public.subscriptions WHERE id='${subscription}')`, 'A later update must not reopen a refunded subscription')}
    `)).not.toThrow();
  });
});
