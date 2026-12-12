/**
 * A full refund of one subscription payment (E3-B9) ends the subscription, but only the refunded
 * payment's license is revoked as `refund`; a license of another, paid invoice of the same
 * subscription ends as `subscription_cancelled`.
 *
 * @see supabase/migrations/20261118000000_release_2026_12_0.sql
 */
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

function sql(body: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], {
    input: `BEGIN; SET LOCAL request.jwt.claims='{"role":"service_role"}'; ${body} ROLLBACK;`, encoding: 'utf8',
  });
}

it('revokes as refund only the license of the refunded renewal', () => {
  const out = sql(`
    CREATE TEMP TABLE p AS SELECT gen_random_uuid() AS id, gen_random_uuid() AS sub, (SELECT user_id FROM public.admin_users LIMIT 1) AS seller,
      'in_b9_first_'||substr(md5(random()::text),1,10) AS first_inv, 'in_b9_renew_'||substr(md5(random()::text),1,10) AS renew_inv;
    INSERT INTO public.products(id,name,slug,price,currency,product_type,recurring_price,billing_interval,billing_interval_count)
      SELECT id,'B9 plan','b9-'||id,0,'PLN','subscription',29,'month',1 FROM p;
    INSERT INTO public.subscriptions(id,product_id,stripe_customer_id,stripe_subscription_id,status)
      SELECT sub,id,'cus_b9','sub_b9_'||substr(md5(random()::text),1,10),'active' FROM p;
    INSERT INTO public.payment_transactions(product_id,subscription_id,stripe_invoice_id,session_id,customer_email,amount,currency,status,created_at)
      SELECT id,sub,first_inv,first_inv,'b9@example.com',2900,'PLN','completed',now()-interval '31 days' FROM p
      UNION ALL SELECT id,sub,renew_inv,renew_inv,'b9@example.com',2900,'PLN','completed',now() FROM p;
    INSERT INTO public.issued_licenses(seller_id,original_seller_id,product_id,email,order_id,kid,license_key)
      SELECT seller,seller,id,'b9@example.com',first_inv,'kid-b9','b9-first-'||first_inv FROM p
      UNION ALL SELECT seller,seller,id,'b9@example.com',renew_inv,'kid-b9','b9-renew-'||renew_inv FROM p;
    UPDATE public.payment_transactions SET refunded_amount=2900,status='refunded' WHERE stripe_invoice_id=(SELECT renew_inv FROM p);
    SELECT jsonb_object_agg(CASE WHEN l.order_id=p.renew_inv THEN 'renewal' ELSE 'first' END,
      jsonb_build_object('revoked',l.revoked_at IS NOT NULL,'reason',l.revocation_reason))
      FROM public.issued_licenses l,p WHERE l.product_id=p.id;`);
  const result = JSON.parse(out.split('\n').find((line) => line.startsWith('{'))!);
  expect(result.renewal).toEqual({ revoked: true, reason: 'refund' });
  expect(result.first).toEqual({ revoked: true, reason: 'subscription_cancelled' });
});
