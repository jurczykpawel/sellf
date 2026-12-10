/**
 * access.granted names only the orders that took money (E3-B4): an abandoned or unpaid checkout of the
 * same buyer is no source order, so a single paid order fills sourceOrder and the buyer language
 * comes from it; with repeat purchases the newest order is first.
 *
 * @see supabase/migrations/20261118000000_release_2026_11_1.sql
 */
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { withCustomerLocale } from '@/lib/webhooks/customer-locale';
import { getTestDatabaseContainer } from '../helpers/database-container';

function sql(body: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], {
    input: `BEGIN; SET LOCAL request.jwt.claims='{"role":"service_role"}'; ${body} ROLLBACK;`, encoding: 'utf8',
  });
}

const buyer = `
  CREATE TEMP TABLE p AS SELECT gen_random_uuid() AS id, (SELECT user_id FROM public.admin_users LIMIT 1) AS uid;
  INSERT INTO public.products(id,name,slug,price,currency) SELECT id,'Source course','source-'||id,49,'PLN' FROM p;
  CREATE TEMP TABLE tx AS SELECT s.status, gen_random_uuid() AS id, s.n FROM (VALUES ('abandoned',1),('pending',2),('completed',3)) s(status,n);
  INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,session_id,metadata,created_at)
    SELECT tx.id,p.id,p.uid,'source@example.com',4900,'PLN',tx.status,'cs_source_'||replace(tx.id::text,'-',''),
      jsonb_build_object('locale','pl'),now()-interval '1 hour'+tx.n*interval '1 minute' FROM tx,p;
`;
const grantedPayload = `SELECT payload FROM public.business_events,p WHERE business_events.product_id=p.id AND event_type='access.granted';`;

it('lists only the paid order and fills sourceOrder, ignoring abandoned and pending checkouts', () => {
  const out = sql(`${buyer}
    INSERT INTO public.user_product_access(user_id,product_id,grant_source) SELECT uid,id,'purchase' FROM p;
    SELECT jsonb_build_object('payload',(${grantedPayload.replace(/;$/, '')}),'paid',(SELECT id FROM tx WHERE status='completed'));`);
  const { payload, paid } = JSON.parse(out.split('\n').find((line) => line.startsWith('{'))!);
  expect(payload.sourceOrders.map((order: { id: string }) => order.id)).toEqual([paid]);
  expect(payload.sourceOrder.id).toBe(paid);
});

it('puts the newest paid order first when the buyer bought twice', () => {
  const out = sql(`${buyer}
    INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,session_id,created_at)
      SELECT gen_random_uuid(),id,uid,'source@example.com',4900,'PLN','completed','cs_source_new_'||replace(gen_random_uuid()::text,'-',''),now() FROM p;
    INSERT INTO public.user_product_access(user_id,product_id,grant_source) SELECT uid,id,'purchase' FROM p;
    SELECT jsonb_build_object('payload',(${grantedPayload.replace(/;$/, '')}),'newest',(SELECT t.id FROM public.payment_transactions t,p WHERE t.product_id=p.id ORDER BY t.created_at DESC LIMIT 1));`);
  const { payload, newest } = JSON.parse(out.split('\n').find((line) => line.startsWith('{'))!);
  expect(payload.sourceOrders).toHaveLength(2);
  expect(payload.sourceOrder).toBeNull();
  expect(payload.sourceOrders[0].id).toBe(newest);
});

it('takes the buyer language from the newest source order when sourceOrder is ambiguous', async () => {
  const reads: string[] = [];
  const db = {
    from: (table: string) => ({
      select: () => ({
        eq: (_column: string, value: string) => ({
          maybeSingle: async () => {
            reads.push(`${table}:${value}`);
            return { data: table === 'payment_transactions' ? { metadata: { locale: 'pl' }, subscription_id: null } : null, error: null };
          },
        }),
        maybeSingle: async () => ({ data: null, error: null }),
      }),
    }),
  };
  const data = await withCustomerLocale('access.granted', {
    customer: { email: 'source@example.com', userId: null },
    sourceOrder: null, sourceOrders: [{ id: 'order-new' }, { id: 'order-old' }],
  }, db as never) as { customer: { locale: string } };
  expect(data.customer.locale).toBe('pl');
  expect(reads).toContain('payment_transactions:order-new');
});
