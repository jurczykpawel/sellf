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
    DELETE FROM public.payment_disputes WHERE transaction_id IN (SELECT id FROM public.payment_transactions WHERE product_id='${product}');
    DELETE FROM public.payment_transactions WHERE product_id='${product}'; DELETE FROM auth.users WHERE id='${user}';
    DELETE FROM public.products WHERE id='${product}';`));
  function buy(transfer = false): { id: string; number: number } {
    const id = randomUUID();
    sql(transfer
      ? `INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,metadata,release_at,pricing_snapshot_version)
        VALUES('${id}','${product}','${user}','${user}@example.com',4000,'PLN','awaiting_payment','bank_transfer','{"access_on_placement":true}',now()-interval '1 minute',1);`
      : `INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,session_id,pricing_snapshot_version)
        VALUES('${id}','${product}','${user}','${user}@example.com',4000,'PLN','completed','stripe','cs_${id.replaceAll('-', '')}',1);`);
    sql(`BEGIN; SELECT set_config('sellf.transfer_order','${transfer ? id : ''}',true);
      SELECT public.grant_product_and_bundle_components('${user}','${product}',NULL,'${id}'); COMMIT;`);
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

it.each([false, true])('names the dispute when a dispute shortens access (kept by another order: %s)', kept => {
  const f = fixture();
  if (kept) f.buy();
  const disputed = f.buy();
  sql(`SELECT public.apply_payment_dispute('${disputed.id}','dp_${disputed.id.replaceAll('-', '')}','needs_response',false,'fraudulent',4000,'pln',now());`);
  expect(f.lastUpdate()).toMatchObject({ reason: 'stripe_dispute', revocationReason: 'dispute' });
});

it.each([
  ['an administrator cancellation', (id: string) => `SELECT public.cancel_unpaid_order('${id}','Buyer changed their mind');`, 'order_cancelled'],
  ['the end of the payment window', (id: string) => `SELECT public.release_unpaid_transfer('${id}',now());`, 'payment_window_expired'],
])('names the transfer order when %s ends its period of access kept by another order', (_case, cancel, reason) => {
  const f = fixture();
  const transfer = f.buy(true);
  expect(f.access().transfer_transaction_id).toBe(transfer.id);
  f.buy();
  sql(cancel(transfer.id));
  expect(sql(`SELECT status FROM public.payment_transactions WHERE id='${transfer.id}'`)).toBe('cancelled');
  expect(f.lastUpdate()).toMatchObject({ reason, sourceOrder: { id: transfer.id, orderNumber: transfer.number } });
  expect(f.access()).not.toBeNull();
});
