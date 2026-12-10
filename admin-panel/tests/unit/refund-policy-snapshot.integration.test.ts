/**
 * The right to a refund follows the product's refund policy at the time of purchase (QA4 AO-S5):
 * the order keeps the policy it was sold with, so changing the product later changes only new
 * purchases. Orders saved before the snapshot existed fall back to the current product setting.
 *
 * @see supabase/migrations/20261118000000_release_2026_11_1.sql
 */
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

function sql(body: string): Record<string, unknown> {
  const out = execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], {
    input: `BEGIN; SET LOCAL request.jwt.claims='{"role":"service_role"}'; ${body} ROLLBACK;`, encoding: 'utf8',
  });
  return JSON.parse(out.split('\n').find((line) => line.startsWith('{'))!);
}

const purchase = (refundable: boolean, days: string) => `
  CREATE TEMP TABLE p AS SELECT gen_random_uuid() AS id, gen_random_uuid() AS tx, (SELECT user_id FROM public.admin_users LIMIT 1) AS uid;
  INSERT INTO public.products(id,name,slug,price,currency,is_refundable,refund_period_days) SELECT id,'Policy course','policy-'||id,49,'PLN',${refundable},${days} FROM p;
  INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,session_id,created_at)
    SELECT tx,id,uid,'policy@example.com',4900,'PLN','completed','cs_policy_'||replace(tx::text,'-',''),now()-interval '3 days' FROM p;
  INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,unit_price,total_price,currency)
    SELECT tx,id,'main_product',49,49,'PLN' FROM p;
`;
const state = `SELECT jsonb_build_object(
  'eligibility',public.check_refund_eligibility((SELECT tx FROM p)),
  'line',(SELECT jsonb_build_object('refundable',refund_policy_is_refundable,'days',refund_policy_period_days) FROM public.payment_line_items WHERE transaction_id=(SELECT tx FROM p)));`;

it('keeps a refundable purchase refundable after the product stops being refundable', () => {
  const r = sql(`${purchase(true, '14')} UPDATE public.products SET is_refundable=false, refund_period_days=NULL WHERE id=(SELECT id FROM p); ${state}`);
  expect(r.eligibility).toMatchObject({ eligible: true, refund_period_days: 14 });
  expect(r.line).toEqual({ refundable: true, days: 14 });
});

it('keeps a non-refundable purchase non-refundable after the product becomes refundable', () => {
  const r = sql(`${purchase(false, 'NULL')} UPDATE public.products SET is_refundable=true, refund_period_days=30 WHERE id=(SELECT id FROM p); ${state}`);
  expect(r.eligibility).toMatchObject({ eligible: false, reason: 'product_not_refundable' });
});

it('keeps the refund period of the purchase when the product period is shortened', () => {
  const r = sql(`${purchase(true, '14')} UPDATE public.products SET refund_period_days=1 WHERE id=(SELECT id FROM p); ${state}`);
  expect(r.eligibility).toMatchObject({ eligible: true, refund_period_days: 14 });
});

it('reads the current product setting for an order saved before the snapshot', () => {
  const r = sql(`${purchase(true, '14')}
    UPDATE public.payment_transactions SET refund_policy_is_refundable=NULL, refund_policy_period_days=NULL WHERE id=(SELECT tx FROM p);
    UPDATE public.products SET is_refundable=false WHERE id=(SELECT id FROM p); ${state}`);
  expect(r.eligibility).toMatchObject({ eligible: false, reason: 'product_not_refundable' });
});

it('lists the purchase with the policy it was sold with', () => {
  const r = sql(`${purchase(true, '14')}
    UPDATE public.products SET is_refundable=false, refund_period_days=NULL WHERE id=(SELECT id FROM p);
    SELECT to_jsonb(x) FROM public.get_user_purchases_with_refund_status((SELECT uid FROM p)) x WHERE x.transaction_id=(SELECT tx FROM p);`);
  expect(r).toMatchObject({ is_refundable: true, refund_period_days: 14, refund_eligible: true });
});

// The buyer files the request (create_refund_request): it follows the purchase-time policy (QA4 AO-S5)
// and still accepts only a paid order (W365) — both rules hold in the same live function.
const buyerRequest = `
  SELECT tx, json_build_object('sub',uid,'role','authenticated')::text AS claims FROM p \\gset
  SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = :'claims';
  SELECT public.create_refund_request(:'tx'::uuid, 'policy at purchase') AS result \\gset
  RESET ROLE;
  SELECT jsonb_build_object('result', :'result'::jsonb,
    'requests', (SELECT coalesce(jsonb_agg(status), '[]') FROM public.refund_requests WHERE transaction_id = :'tx'::uuid));`;

it('accepts a buyer request on a paid purchase whose product later stopped being refundable', () => {
  const r = sql(`${purchase(true, '14')} UPDATE public.products SET is_refundable=false, refund_period_days=NULL WHERE id=(SELECT id FROM p); ${buyerRequest}`);
  expect(r.result).toMatchObject({ success: true, status: 'pending' });
  expect(r.requests).toEqual(['pending']);
});

it('refuses a buyer request on an unpaid order even though it was sold as refundable', () => {
  const r = sql(`${purchase(true, '14')}
    UPDATE public.payment_transactions SET status='awaiting_payment' WHERE id=(SELECT tx FROM p);
    UPDATE public.products SET is_refundable=false, refund_period_days=NULL WHERE id=(SELECT id FROM p); ${buyerRequest}`);
  expect(r.result).toMatchObject({ success: false, error: 'payment_not_refundable' });
  expect(r.requests).toEqual([]);
});
