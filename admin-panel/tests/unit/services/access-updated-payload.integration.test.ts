/**
 * access.updated payloads as a receiver reads them from the committed business event:
 * the original grant date stays in grantedAt, the change time is updatedAt, and a refund that
 * shortens access names the refunded order and why.
 *
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W419 section)
 */
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { afterEach, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

function sql(body: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-XAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
    input: `SET request.jwt.claims='{"role":"service_role"}'; ${body}`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim().split('\n').at(-1)!;
}

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

function fixture() {
  const user = randomUUID(), product = randomUUID();
  sql(`INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${user}','${user}@example.com',now());
    INSERT INTO public.products(id,name,slug,price,currency,auto_grant_duration_days,allow_repeat_purchase)
    VALUES('${product}','Course','${product}',40,'PLN',30,true);`);
  cleanups.push(() => sql(`DELETE FROM public.business_events WHERE product_id='${product}';
    DELETE FROM public.payment_transactions WHERE product_id='${product}'; DELETE FROM auth.users WHERE id='${user}';
    DELETE FROM public.products WHERE id='${product}';`));
  function buy(): { id: string; number: number } {
    const id = randomUUID();
    sql(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,session_id,pricing_snapshot_version)
      VALUES('${id}','${product}','${user}','${user}@example.com',4000,'PLN','completed','stripe','cs_${id.replaceAll('-', '')}',1);`);
    sql(`SELECT public.grant_product_and_bundle_components('${user}','${product}',NULL,'${id}');`);
    return { id, number: Number(sql(`SELECT order_number FROM public.payment_transactions WHERE id='${id}'`)) };
  }
  const lastUpdate = (): Record<string, unknown> & { access: Record<string, unknown> } => JSON.parse(sql(
    `SELECT payload FROM public.business_events WHERE product_id='${product}' AND event_type='access.updated'
      ORDER BY created_at DESC, id DESC LIMIT 1`));
  const access = () => JSON.parse(sql(`SELECT row_to_json(a) FROM public.user_product_access a WHERE user_id='${user}' AND product_id='${product}'`));
  return { user, product, buy, lastUpdate, access };
}

it('keeps the first grant date in grantedAt and reports the change time in updatedAt', () => {
  const f = fixture();
  f.buy();
  const first = f.access();
  f.buy();
  const event = f.lastUpdate();
  expect(event.access.grantedAt).toBe(first.access_granted_at);
  expect(event.accessGrantedAt).toBe(first.access_granted_at);
  expect(typeof event.access.updatedAt).toBe('string');
  expect(new Date(event.access.updatedAt as string).getTime()).toBeGreaterThan(new Date(first.access_granted_at).getTime());
});

it('names the refunded order and the refund when a refund shortens access kept by another order', () => {
  const f = fixture();
  f.buy();
  const refunded = f.buy();
  sql(`UPDATE public.payment_transactions SET status='refunded',refunded_amount=amount WHERE id='${refunded.id}';
    SELECT public.revoke_order_product_access('${refunded.id}','${f.user}','${f.product}');`);
  const event = f.lastUpdate();
  expect(event).toMatchObject({
    reason: 'payment_refunded',
    revocationReason: 'refund',
    sourceOrder: { id: refunded.id, orderNumber: refunded.number },
  });
  expect(f.access()).not.toBeNull();
});
