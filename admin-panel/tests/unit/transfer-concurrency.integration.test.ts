/** Concurrent settlement and refund. @see supabase/migrations/20261225090000_release_2026_12_7.sql */
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

it.each(['account', 'claimed guest', 'participant claiming guest'])('settles a purchase alongside a transfer refund for %s', async mode => {
  const [product, bump, buyer, admin, old, next] = Array.from({ length: 6 }, () => randomUUID());
  const participant = mode === 'participant claiming guest';
  const email = buyer + '@example.com';
  const args = ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'];
  const role = `SET request.jwt.claims='{"role":"service_role"}';`;
  const sql = (input: string) => execFileSync('docker', args, { input: role + input, encoding: 'utf8' }).trim();
  const session = (name: string) => {
    const child = spawn('docker', args);
    let output = '';
    child.stderr.on('data', chunk => { output += chunk; });
    child.stdout.on('data', chunk => { output += chunk; });
    child.stdin.write(`${role} BEGIN; SET LOCAL statement_timeout='15s'; SET application_name='${name}';\n`);
    return { input: child.stdin, done: new Promise<string>(resolve => child.on('close', () => resolve(output.trim()))) };
  };
  sql(`BEGIN;
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ('${buyer}','${email}',now()),('${admin}','${admin}@example.com',now());
    INSERT INTO public.admin_users(user_id) VALUES ('${admin}') ON CONFLICT DO NOTHING;
    INSERT INTO public.products(id,name,slug,price,currency,sale_price,sale_quantity_sold) VALUES
      ('${product}','Main','${product}',20,'PLN',10,1),('${bump}','Extra','${bump}',20,'PLN',NULL,0);
    INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,amount,currency,status,payment_provider,pricing_snapshot_version,order_details)
    VALUES ('${old}','${product}',${mode === 'account' ? `'${buyer}'` : 'NULL'},'${email}',1000,'PLN','completed','bank_transfer',1,'{}'),
      ('${next}','${product}',NULL,'${participant ? next + '@example.com' : email}',${participant ? 3000 : 1000},'PLN','awaiting_payment','bank_transfer',1,
      '${participant ? JSON.stringify({ participants: { people: [{ email }] } }) : '{}'}');
    INSERT INTO public.sale_unit_counts(transaction_id,product_id,units) VALUES ('${old}','${product}',1);
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,unit_price,total_price,currency)
      VALUES ('${next}','${product}','main_product',10,10,'PLN')
      ${participant ? `,('${next}','${bump}','order_bump',20,20,'PLN')` : ''};
    ${mode === 'account' ? `SELECT public.grant_product_and_bundle_components('${buyer}','${product}',NULL,'${old}');`
      : `INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,transaction_id) VALUES ('${email}','${product}',1000,'${old}');`}
    ${mode === 'claimed guest' ? `SELECT public.claim_guest_purchases_for_user('${buyer}');` : ''}
    COMMIT;`);
  const first = session(old);
  const second = session(next);
  try {
    if (!participant) {
      expect(sql(`SELECT count(*) FROM public.user_product_access WHERE user_id='${buyer}' AND product_id='${product}';`)).toBe('1');
    }
    const refund = `SELECT public.record_transfer_refund('${old}','${admin}','{"type":"user","id":"${admin}"}','admin','${old}',p_has_slot=>true)->>'success';`;
    const buy = `SELECT public.complete_offline_order('${next}',${participant ? 3000 : 1000})->>'success';`;
    first.input.write(`SELECT FROM public.${participant ? 'payment_transactions' : 'products'} WHERE id='${participant ? old : product}' FOR ${participant ? 'UPDATE' : 'NO KEY UPDATE'};
      SET application_name='ready-${old}';\n`);
    await expect.poll(() => sql(`SELECT count(*) FROM pg_stat_activity WHERE application_name='ready-${old}' AND state='idle in transaction';`), { timeout: 8000 }).toBe('1');
    second.input.end(`${participant ? buy : refund} COMMIT;\n`);
    await expect.poll(() => sql(`SELECT count(*) FROM pg_stat_activity WHERE application_name='${next}' AND wait_event_type='Lock';`), { timeout: 8000 }).toBe('1');
    first.input.end(`${participant ? refund : buy} COMMIT;\n`);
    expect(await Promise.all([first.done, second.done])).toEqual(['true', 'true']);
    expect(sql(`SELECT sale_quantity_sold FROM public.products WHERE id='${product}';
      SELECT count(*) FROM public.user_product_access WHERE user_id='${buyer}' AND product_id='${participant ? bump : product}';
      SELECT count(*) FROM public.business_events WHERE event_type='refund.issued' AND payload->>'transactionId'='${old}';
      SELECT sum(amount)::int FROM public.transfer_refunds WHERE transaction_id='${old}';`)).toBe('1\n1\n1\n1000');
  } finally {
    for (const s of [first, second]) if (!s.input.writableEnded) s.input.end();
    await Promise.all([first.done, second.done]);
    sql(`DELETE FROM public.payment_transactions WHERE id IN ('${old}','${next}');
      DELETE FROM public.products WHERE id IN ('${product}','${bump}');
      DELETE FROM auth.users WHERE id IN ('${buyer}','${admin}');`);
  }
}, 40000);
