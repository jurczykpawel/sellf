/** Observe each recorded processor refund independently and retain notification progress. */
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import full from '../fixtures/stripe/refund_list_full.json';
import pending from '../fixtures/stripe/refund_pending.json';
import partial from '../fixtures/stripe/refund_list_partial.json';
import { deriveDeliveryReference } from '@/lib/services/webhook-service';
import { getTestDatabaseContainer } from '../helpers/database-container';

it('records one issuance and one version per actual processor-status transition @J35', () => {
  const refund = full.data[0];
  const sql = `BEGIN;
    INSERT INTO public.products(id,name,slug,price,currency) VALUES
      ('e5100000-0000-4000-a000-000000000001','Refund observation','refund-observation',11,'PLN');
    INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,amount,currency,status) VALUES
      ('e5100000-0000-4000-a000-000000000002','e5100000-0000-4000-a000-000000000001','fixture@example.com','pi_refund_observation',${refund.amount},'PLN','completed');
    DO $test$ DECLARE r record; BEGIN
      SELECT * INTO r FROM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','${pending.id}',${pending.amount},'${pending.currency}','${pending.status}');
      IF r.refund_version<>1 OR r.previous_status IS NOT NULL OR r.notified_version<>0 THEN RAISE EXCEPTION 'Initial refund contract'; END IF;
      PERFORM public.confirm_refund_notification('${pending.id}',1);
      SELECT * INTO r FROM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','${pending.id}',${pending.amount},'${pending.currency}','${pending.status}');
      IF r.refund_version<>1 OR r.notified_version<>1 THEN RAISE EXCEPTION 'Duplicate changed version'; END IF;
      SELECT * INTO r FROM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','${pending.id}',${pending.amount},'${pending.currency}','${refund.status}');
      IF r.refund_version<>2 OR r.previous_status<>'pending' OR r.notified_version<>0 THEN RAISE EXCEPTION 'Status change contract'; END IF;
      SELECT * INTO r FROM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','${refund.id}',${refund.amount},'${refund.currency}','${refund.status}');
      IF r.refund_version<>1 THEN RAISE EXCEPTION 'A different refund must have its own issuance'; END IF;
    END $test$;
    DO $test$ DECLARE versions integer[]; r record; BEGIN
      SELECT array_agg(refund_version ORDER BY refund_version) INTO versions FROM public.observe_payment_refund(
        'e5100000-0000-4000-a000-000000000002','${partial.data[0].id}',${partial.data[0].amount},'${partial.data[0].currency}','${partial.data[0].status}','${pending.status}');
      IF versions<>ARRAY[1,2] THEN RAISE EXCEPTION 'Initial and current observations must both survive'; END IF;
      PERFORM public.confirm_refund_notification('${partial.data[0].id}',2);
      SELECT * INTO r FROM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','${partial.data[0].id}',${partial.data[0].amount},'${partial.data[0].currency}','${partial.data[0].status}');
      IF r.refund_version<>1 OR r.refund_status<>'pending' THEN RAISE EXCEPTION 'An older pending notification was lost'; END IF;
    END $test$;
    DO $test$ DECLARE r record; BEGIN
      -- Stripe: failed and canceled are final; succeeded can still fail or require action.
      PERFORM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','re_terminal_failed',${refund.amount},'PLN','succeeded');
      PERFORM public.confirm_refund_notification('re_terminal_failed',1);
      SELECT * INTO r FROM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','re_terminal_failed',${refund.amount},'PLN','failed');
      IF r.refund_version<>2 OR r.refund_status<>'failed' THEN RAISE EXCEPTION 'Succeeded to failed is a real transition'; END IF;
      PERFORM public.confirm_refund_notification('re_terminal_failed',2);
      SELECT * INTO r FROM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','re_terminal_failed',${refund.amount},'PLN','succeeded');
      IF r.refund_version<>2 OR r.refund_status<>'failed' OR r.notified_version<>2 THEN RAISE EXCEPTION 'A stale succeeded read reopened a failed refund'; END IF;
      PERFORM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','re_terminal_canceled',${refund.amount},'PLN','requires_action');
      PERFORM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','re_terminal_canceled',${refund.amount},'PLN','canceled');
      PERFORM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','re_terminal_canceled',${refund.amount},'PLN','pending');
      IF (SELECT (status,version)<>('canceled',2) FROM public.payment_refunds WHERE stripe_refund_id='re_terminal_canceled') THEN
        RAISE EXCEPTION 'A stale read reopened a canceled refund'; END IF;
      PERFORM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','re_returned',${refund.amount},'PLN','succeeded');
      PERFORM public.observe_payment_refund('e5100000-0000-4000-a000-000000000002','re_returned',${refund.amount},'PLN','requires_action');
      IF (SELECT (status,version)<>('requires_action',2) FROM public.payment_refunds WHERE stripe_refund_id='re_returned') THEN
        RAISE EXCEPTION 'Returned funds after success are a real transition'; END IF;
    END $test$;
    INSERT INTO public.webhook_endpoints(id,url,secret,events,is_active) VALUES
      ('e5100000-0000-4000-a000-000000000003','https://example.com/refund-contract','fixture-secret',ARRAY['refund.issued','refund.updated'],true);
    SELECT public.enqueue_webhook_delivery('e5100000-0000-4000-a000-000000000004','e5100000-0000-4000-a000-000000000003','refund.issued','{}',
      '${deriveDeliveryReference('refund.issued', { refund: { stripeRefundId: refund.id, statusVersion: 1 } })}',5);
    SELECT public.enqueue_webhook_delivery('e5100000-0000-4000-a000-000000000005','e5100000-0000-4000-a000-000000000003','refund.issued','{}',
      '${deriveDeliveryReference('refund.issued', { refund: { stripeRefundId: refund.id, statusVersion: 1 } })}',5);
    DO $test$ BEGIN
      IF (SELECT count(*) FROM public.webhook_logs WHERE endpoint_id='e5100000-0000-4000-a000-000000000003')<>1 THEN RAISE EXCEPTION 'A refund was enqueued twice'; END IF;
    END $test$;
    SET LOCAL ROLE authenticated;
    DO $test$ BEGIN
      IF has_function_privilege(current_user,'public.observe_payment_refund(uuid,text,integer,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Unexpected refund function privilege'; END IF;
      IF has_table_privilege(current_user,'public.payment_refunds','SELECT') THEN RAISE EXCEPTION 'Unexpected refund table privilege'; END IF;
    END $test$;
    ROLLBACK;`;
  expect(() => execFileSync('docker', ['exec','-i',getTestDatabaseContainer(),'psql','-U','postgres','-v','ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' })).not.toThrow();
});

it('a delivery that records the refund while its notification is confirmed waits instead of deadlocking', async () => {
  const [product, order, refund] = [randomUUID(), randomUUID(), `re_${randomUUID().replaceAll('-', '')}`];
  const args = ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'];
  const sql = (input: string) => execFileSync('docker', args, { input, encoding: 'utf8' }).trim();
  const run = (statement: string) => {
    const child = spawn('docker', args);
    let err = '';
    child.stderr.on('data', chunk => { err += chunk; });
    child.stdin.write(`${statement}\n`);
    return { child, finished: new Promise<string>(done => child.on('close', () => done(err))) };
  };
  const waiting = (name: string) => expect.poll(() => sql(`SELECT count(*) FROM pg_stat_activity WHERE application_name='${name}' AND wait_event_type='Lock';`),
    { timeout: 10_000 }).toBe('1');
  const observe = `SELECT * FROM public.observe_payment_refund('${order}','${refund}',1000,'PLN','succeeded');`;
  sql(`INSERT INTO public.products(id,name,slug,price,currency) VALUES('${product}','Refund lock order','refund-lock-${product}',11,'PLN');
    INSERT INTO public.payment_transactions(id,product_id,customer_email,session_id,amount,currency,status)
      VALUES('${order}','${product}','fixture@example.com','pi_${product.replaceAll('-', '')}',1000,'PLN','completed');
    ${observe}`);
  const holder = run(`BEGIN; SELECT 1 FROM public.payment_refunds WHERE stripe_refund_id='${refund}' FOR UPDATE;
    SET application_name='holder-${refund}';`);
  try {
    await expect.poll(() => sql(`SELECT count(*) FROM pg_stat_activity WHERE application_name='holder-${refund}' AND state='idle in transaction';`),
      { timeout: 10_000 }).toBe('1');
    // The delivery is first in the queue for the refund; the confirmation comes second.
    const delivery = run(`SET application_name='observe-${refund}'; ${observe}`);
    delivery.child.stdin.end();
    await waiting(`observe-${refund}`);
    const confirmation = run(`SET application_name='confirm-${refund}'; SELECT public.confirm_refund_notification('${refund}',1);`);
    confirmation.child.stdin.end();
    await waiting(`confirm-${refund}`);
    holder.child.stdin.end('COMMIT;\n');
    expect(await Promise.all([delivery.finished, confirmation.finished])).toEqual(['', '']);
    expect(sql(`SELECT r.notified_version, e.notified FROM public.payment_refunds r JOIN public.payment_refund_events e USING(stripe_refund_id) WHERE stripe_refund_id='${refund}';`)).toBe('1|t');
  } finally {
    if (!holder.child.stdin.writableEnded) holder.child.stdin.end();
    await holder.finished;
    sql(`DELETE FROM public.payment_transactions WHERE id='${order}'; DELETE FROM public.products WHERE id='${product}';`);
  }
}, 40_000);
