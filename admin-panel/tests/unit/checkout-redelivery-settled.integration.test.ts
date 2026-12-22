/**
 * Stripe redelivers checkout.session.completed / payment_intent.succeeded for days while a delivery
 * fails. For an order already refunded or disputed the redelivery is the same payment, not a
 * mismatch: it gets a final outcome the webhook acknowledges, instead of a retried 500.
 * @see supabase/migrations/20261118000000_release_2026_12_0.sql (process_stripe_payment_completion_with_bump)
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { ORDER_ALREADY_SETTLED, TERMINAL_FAILURE_REASONS } from '@/app/api/webhooks/stripe/retriable-events';
import { getTestDatabaseContainer } from '../helpers/database-container';

const product = 'e3760000-0000-4000-b000-000000000001';
const tx = 'e3760000-0000-4000-b000-000000000002';

function run(status: string, amount = 1100): string {
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO public.products(id,name,slug,price,currency) VALUES('${product}','Settled','w376-settled',11,'PLN');
    INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,refunded_amount)
      VALUES('${tx}','${product}','w376-settled@example.com','cs_w376_settled','pi_w376_settled',1100,'PLN','completed',0);
    UPDATE public.payment_transactions SET status='${status}',
      refunded_amount=CASE '${status}' WHEN 'refunded' THEN 1100 WHEN 'partially_refunded' THEN 500 ELSE 0 END WHERE id='${tx}';
    SELECT public.process_stripe_payment_completion_with_bump('cs_w376_settled','${product}','w376-settled@example.com',${amount},'pln','pi_w376_settled')->>'error';
    ROLLBACK;`;
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim().split('\n').at(-2)!;
}

describe('redelivered completion of a settled order @J34', () => {
  it.each(['refunded', 'partially_refunded', 'disputed'])('is final for a %s order @J34', status => {
    expect(run(status)).toBe(ORDER_ALREADY_SETTLED);
    expect(TERMINAL_FAILURE_REASONS.has(ORDER_ALREADY_SETTLED)).toBe(true);
  });

  it('stays a mismatch when the redelivered payment differs from the order @J34', () => {
    expect(run('refunded', 999)).toBe('Order details do not match');
  });
});
