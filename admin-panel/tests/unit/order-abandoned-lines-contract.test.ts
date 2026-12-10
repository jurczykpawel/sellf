/**
 * order.abandoned `lines` keep the documented payload contract: internal columns of payment_line_items, such as the
 * refund policy snapshot (refund_policy_*), stay out of the webhook.
 * @see supabase/migrations/20261118000000_release_2026_11_1.sql (capture_business_event)
 */
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

function sql(body: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], {
    input: `BEGIN; ${body} ROLLBACK;`, encoding: 'utf8',
  });
}

it('omits the refund policy snapshot from order.abandoned lines', () => {
  const out = sql(`
    CREATE TEMP TABLE o AS SELECT gen_random_uuid() AS tx, gen_random_uuid() AS product;
    INSERT INTO public.products(id,name,slug,price,currency,is_refundable,refund_period_days)
      SELECT product,'Abandoned lines','abandoned-lines-'||product,49,'PLN',true,14 FROM o;
    INSERT INTO public.payment_transactions(id,product_id,customer_email,amount,currency,status,session_id)
      SELECT tx,product,'abandoned@example.com',4900,'PLN','pending','cs_abandoned_'||replace(tx::text,'-','') FROM o;
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency)
      SELECT tx,product,'main_product',1,49,49,'PLN' FROM o;
    UPDATE public.payment_transactions SET status='abandoned' WHERE id=(SELECT tx FROM o);
    SELECT payload->'lines'->0 FROM public.business_events WHERE event_type='order.abandoned' AND product_id=(SELECT product FROM o);`);
  const line = JSON.parse(out.split('\n').find((row) => row.startsWith('{'))!);
  expect(line).toMatchObject({ item_type: 'main_product', currency: 'PLN' });
  expect(Object.keys(line).filter((key) => key.startsWith('refund_policy_') || key === 'metadata')).toEqual([]);
});
