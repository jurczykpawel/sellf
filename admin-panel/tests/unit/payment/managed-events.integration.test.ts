/** MP0 t6 Stripe objects, reduced to event fields. Each order has its own local Stripe references. */
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/webhooks/stripe/route';
import { GET as list } from '@/app/api/v1/payments/route';
import { GET as read } from '@/app/api/v1/payments/[id]/route';
import { POST as apiRefund } from '@/app/api/v1/payments/[id]/refund/route';
import { processRefund } from '@/lib/actions/payment';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { WebhookService } from '@/lib/services/webhook-service';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import samples from './managed-events.json';
import * as adminClients from '@/lib/supabase/admin';

const stub = vi.hoisted(() => ({
  admin: '', slot: vi.fn(), create: vi.fn(), refunds: vi.fn(), charge: vi.fn(), refund: vi.fn(), intent: vi.fn(), sessions: vi.fn(),
}));
vi.mock('@/lib/api', async original => ({
  ...await original<typeof import('@/lib/api')>(), requireScope: vi.fn(),
  authenticate: async () => ({ supabase: db, admin: { userId: stub.admin }, method: 'api_key', apiKey: { id: stub.admin } }),
}));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: (run: (ctx: unknown) => unknown) => run({ dataClient: db, user: { id: stub.admin } }) }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: () => 't=1,v1=signature' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/rate-limiting', async original => ({
  ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true, takeRateLimitSlot: stub.slot,
}));
vi.mock('@/lib/stripe/server', () => ({
  verifyWebhookSignature: JSON.parse,
  getStripeServer: async () => ({
    charges: { retrieve: stub.charge }, refunds: { retrieve: stub.refund, list: stub.refunds, create: stub.create },
    paymentIntents: { retrieve: stub.intent }, checkout: { sessions: { list: stub.sessions } },
    invoicePayments: { list: async () => ({ data: [] }) },
  }),
}));

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const sql = (input: string) => execFileSync('docker', ['exec','-i',getTestDatabaseContainer(),'psql','-U','postgres','-Atq','-v','ON_ERROR_STOP=1'], { input, encoding: 'utf8' }).trim();
const uuid = () => crypto.randomUUID();
const cleanup: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  while (cleanup.length) sql(cleanup.pop()!);
});

async function order(mode: 'managed' | 'direct' | null = 'managed', guest = false, gbp = false) {
  const id = uuid(), main = uuid(), bump = uuid(), buyer = uuid(), admin = uuid(), endpoint = uuid();
  const key = id.replaceAll('-', ''), pi = 'pi_' + key, cs = 'cs_test_' + key, email = key + '@example.test';
  const managed = mode === 'managed';
  stub.admin = admin;
  const dispatch = vi.spyOn(WebhookDispatcher, 'dispatch').mockResolvedValue({
    ok: true, httpStatus: 200, responseBody: '', errorMessage: null, durationMs: 1,
  });
  const marker = await getStripeInstanceId();
  stub.intent.mockResolvedValue({ id: pi, metadata: { sellf_instance: marker }, managed_payments: { enabled: managed } });
  stub.sessions.mockResolvedValue({ data: [{ id: cs, metadata: { product_id: main, sellf_instance: marker } }] });
  cleanup.push(`
    DELETE FROM public.webhook_endpoints WHERE id='${endpoint}';
    DELETE FROM public.issued_licenses WHERE order_id='${pi}';
    DELETE FROM public.guest_purchases WHERE transaction_id='${id}';
    DELETE FROM public.user_product_access WHERE user_id='${buyer}';
    DELETE FROM public.payment_line_items WHERE transaction_id='${id}';
    DELETE FROM public.payment_transactions WHERE product_id='${main}';
    DELETE FROM public.products WHERE id IN ('${main}','${bump}');
    DELETE FROM auth.users WHERE id IN ('${buyer}','${admin}');`);
  sql(`BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${admin}','seller-${email}',now()),('${buyer}','${guest ? 'other-' : ''}${email}',now());
    INSERT INTO public.products(id,name,slug,price,currency) VALUES ('${main}','Course','${main}',400,'PLN'),('${bump}','Extra','${bump}',100,'PLN');
    INSERT INTO public.webhook_endpoints(id,url,secret,events,product_filter_mode)
      VALUES('${endpoint}','https://localhost/receive','whsec_test','{refund.issued,refund.updated,dispute.created,dispute.closed}','selected');
    INSERT INTO public.webhook_endpoint_products(webhook_endpoint_id,product_id) VALUES('${endpoint}','${main}');
    COMMIT;`);
  const settle = () => sql(`BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,sales_mode,tax_liability,presentment_amount,presentment_currency)
    VALUES('${id}','${main}',${guest ? 'NULL' : `'${buyer}'`},'${email}','${cs}','${pi}',50000,'PLN','completed',${mode ? `'${mode}'` : 'NULL'},${managed ? "'stripe'" : 'NULL'},${gbp ? "9836,'GBP'" : 'NULL,NULL'});
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
      VALUES('${id}','${main}','main_product',1,400,400,'PLN','Course'),('${id}','${bump}','order_bump',1,100,100,'PLN','Extra');
    SELECT set_config('sellf.paid_order','${id}',true);
    ${guest ? `INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,session_id,transaction_id)
      VALUES('${email}','${main}',50000,'${cs}','${id}');` : `
      SELECT public.grant_product_and_bundle_components('${buyer}','${main}',NULL,'${id}');
      SELECT public.grant_product_access_service_role('${buyer}','${bump}');`}
    INSERT INTO public.issued_licenses(seller_id,original_seller_id,product_id,email,order_id,kid,license_key)
      VALUES('${admin}','${admin}','${main}','${email}','${pi}','${key}','e30.${key}');
    COMMIT;`);
  const charge = { id: 'ch_' + key, created: Math.floor(Date.now() / 1000), payment_intent: pi, amount: 50000, currency: 'pln', amount_refunded: 0 };
  const send = async (type: string, value: object, status = 200) => {
    const body = JSON.stringify({ type, created: 1797857300, id: 'evt_' + uuid(), data: { object: value } });
    for (let i = 0; i < 2; i++) {
      const result = await POST(new NextRequest('http://localhost/api/webhooks/stripe', { method: 'POST', body }));
      expect(result.status).toBe(status);
    }
  };
  const refund = async (step: 'first' | 'rest' | 'full' | 'failed', code = 200, metadata = {}) => {
    const data = samples[step];
    const value = { ...data, id: 're_' + key + (step === 'failed' ? 'full' : step), charge: charge.id, payment_intent: pi, metadata };
    charge.amount_refunded = step === 'failed' ? 0 : step === 'first' ? 10000 : 50000;
    stub.charge.mockResolvedValue({ ...charge, refunds: { data: [value] } });
    stub.refund.mockResolvedValue(value);
    await send(step === 'failed' ? 'refund.updated' : 'refund.created', value, code);
    if (step !== 'failed') await send('charge.refunded', { ...charge, metadata }, code);
  };
  const dispute = (status: string, code = 200, metadata = {}) => {
    stub.charge.mockResolvedValue(charge);
    const open = status === 'needs_response' || status === 'warning_needs_response';
    return send('charge.dispute.' + (open ? 'created' : 'closed'), {
      ...(open ? samples.open : samples.lost), status, id: 'du_' + key, charge: charge.id, payment_intent: pi, metadata,
    }, code);
  };
  const state = async () => (await db.from('payment_transactions').select('*').eq('id',id).single().throwOnError()).data;
  const rights = async (active: boolean, independent = false) => {
    const products = guest ? await db.from('guest_purchases').select('product_id').eq('transaction_id',id).throwOnError()
      : await db.from('user_product_access').select('product_id').eq('user_id',buyer).or('access_expires_at.is.null,access_expires_at.gt.now').throwOnError();
    expect(products.data.map(p => p.product_id).sort()).toEqual(active ? (guest ? [main] : [main,bump].sort()) : independent ? [main] : []);
    expect((await db.from('issued_licenses').select('id').eq('order_id',pi).is('revoked_at',null).throwOnError()).data).toHaveLength(active ? 1 : 0);
  };
  const deliveries = () => dispatch.mock.calls.filter(([target]) => target.id === endpoint).map(call => call[2] as { id: string; event: string });
  const audit = async () => (await db.from('audit_log').select('performed_by,new_values').eq('new_values->>order_number', String((await state()).order_number))
    .in('new_values->>action',['managed_refund_external','managed_dispute_external']).order('performed_at').throwOnError()).data;
  const repeatCheckout = () => send('checkout.session.completed', {
    id: cs, mode: 'payment', status: 'complete', payment_status: 'paid', payment_intent: pi, amount_total: 50000, currency: 'pln',
    metadata: { sellf_instance: marker, product_id: main }, managed_payments: { enabled: managed }, customer_details: { email },
  });
  return { id, key, main, bump, admin, pi, cs, email, charge, settle, repeatCheckout, state, rights, refund, dispute, deliveries, audit, buyer, endpoint };
}

it.each(['managed','direct',null] as const)('reports payment fields in both API reads for %s', async mode => {
  const o = await order(mode, false, mode === 'managed');
  o.settle();
  const url = 'http://localhost/api/v1/payments';
  const rows = (await (await list(new NextRequest(url + '?product_id=' + o.main))).json()).data;
  const row = (await (await read(new NextRequest(url + '/' + o.id), { params: Promise.resolve({ id: o.id }) })).json()).data;
  const managed = mode === 'managed';
  const expected = { id: o.id, amount: 50000, currency: 'PLN', sales_mode: mode ?? 'direct', document_issuer: managed ? 'link' : 'shop',
    tax_liability: managed ? 'stripe' : null, presentment_amount: managed ? 9836 : null, presentment_currency: managed ? 'GBP' : null };
  expect(rows).toMatchObject([expected]);
  expect(row).toMatchObject(expected);
});

it.each(['account','guest','independent'])('handles successive partial refunds for %s', async buyer => {
  const o = await order('managed', buyer === 'guest');
  o.settle();
  if (buyer === 'independent') sql(`BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status)
    VALUES('${o.main}','${o.main}','${o.buyer}','${o.email}','cs_other_${o.key}',40000,'PLN','completed');
    SELECT set_config('sellf.paid_order','${o.main}',true);
    SELECT public.grant_product_and_bundle_components('${o.buyer}','${o.main}',NULL,'${o.main}'); COMMIT;`);
  await o.refund('first');
  expect(await o.state()).toMatchObject({ status: 'partially_refunded', refunded_amount: 10000 });
  await o.rights(true);
  await o.refund('rest');
  expect(await o.state()).toMatchObject({ status: 'refunded', refunded_amount: 50000 });
  await o.rights(false, buyer === 'independent');
  expect((await o.audit()).map(entry => entry.new_values.amount)).toEqual([10000,40000]);
  expect(o.deliveries()).toMatchObject([10000,40000].map(amount => ({ event: 'refund.issued', data: { refund: { amount, source: 'stripe_webhook' } } })));
});

it.each([true,false])('restores a failed full refund once (guest %s)', async guest => {
  const o = await order('managed',guest,true);
  o.settle();
  await o.refund('full');
  await o.rights(false);
  await o.refund('failed');
  await o.rights(true);
  expect((await o.state()).status).toBe('completed');
  expect(sql(`SELECT count(*) FROM public.business_events WHERE product_id='${o.main}' AND event_type='license.restored'`)).toBe('1');
  expect(o.deliveries()).toMatchObject(['refund.issued','refund.updated'].map(event => ({ event, data: { payment: {
    amount: 50000, currency: 'PLN', salesMode: 'managed', documentIssuer: 'link', taxLiability: 'stripe', presentmentAmount: 9836, presentmentCurrency: 'GBP',
  } } })));
  const delivery = o.deliveries()[1];
  await db.from('webhook_logs').update({ status: 'failed' }).eq('id',delivery.id).throwOnError();
  await WebhookService.retry(delivery.id, db);
  expect(o.deliveries()[2]).toMatchObject({ id: delivery.id, event: 'refund.updated' });
});

it.each(['lost','won','warning_closed','refunded'])('resolves a dispute as %s', async outcome => {
  const o = await order('managed',outcome === 'warning_closed');
  o.settle();
  await o.dispute(outcome === 'warning_closed' ? 'warning_needs_response' : 'needs_response');
  await o.rights(false);
  if (outcome === 'refunded') await o.refund('full');
  await o.dispute(outcome === 'refunded' ? 'won' : outcome);
  await o.rights(outcome === 'won' || outcome === 'warning_closed');
  expect(o.deliveries().filter(d => d.event.startsWith('dispute'))).toMatchObject(['dispute.created','dispute.closed'].map(event =>
    ({ event, data: { payment: { salesMode: 'managed', documentIssuer: 'link', taxLiability: 'stripe', presentmentAmount: null, presentmentCurrency: null } } })));
});

it.each(['partial refund then the rest', 'panel refund', 'lost dispute', 'won dispute'])(
  'settles a %s after the seller has turned the mode off', async change => {
    const previous = sql('SELECT managed_payments_enabled FROM public.shop_config');
    cleanup.push(`UPDATE public.shop_config SET managed_payments_enabled='${previous}';`);
    sql('UPDATE public.shop_config SET managed_payments_enabled=false');
    const o = await order();
    o.settle();
    if (change.endsWith('dispute')) {
      await o.dispute('needs_response');
      await o.rights(false);
      await o.dispute(change === 'won dispute' ? 'won' : 'lost');
      await o.rights(change === 'won dispute');
      return;
    }
    if (change === 'panel refund') {
      stub.charge.mockResolvedValue({ ...o.charge, refunds: { data: [] } });
      stub.refunds.mockResolvedValue({ data: [] });
      stub.slot.mockResolvedValue({ allowed: true });
      stub.create.mockResolvedValue({ ...samples.full, id: 're_panel_' + o.key, charge: o.charge.id, payment_intent: o.pi, metadata: {} });
      expect(await processRefund({ transactionId: o.id })).toMatchObject({ success: true });
    } else {
      await o.refund('first');
      await o.rights(true);
      await o.refund('rest');
    }
    expect(await o.state()).toMatchObject({ status: 'refunded', refunded_amount: 50000 });
    await o.rights(false);
  });

it.each(['refund','dispute'])('retries an early %s and ignores unrelated payments', async kind => {
  const o = await order();
  const run = (code: number, metadata = {}) => kind === 'refund' ? o.refund('full',code,metadata) : o.dispute('needs_response',code,metadata);
  await run(500);
  stub.sessions.mockResolvedValue({ data: [] });
  await run(500);
  stub.intent.mockResolvedValue({ id: o.pi, metadata: {}, managed_payments: { enabled: true } });
  await run(200);
  expect((await db.from('admin_actions').select('id').eq('target_id',o.pi).throwOnError()).data).toEqual([]);
  expect((await db.from('payment_transactions').select('id').eq('stripe_payment_intent_id',o.pi).throwOnError()).data).toEqual([]);
  expect(o.deliveries()).toEqual([]);
  o.settle();
  await run(200,{ sellf_instance: 'other' });
  await o.rights(true);
  expect(o.deliveries()).toEqual([]);
  expect(await o.audit()).toEqual([]);
  await run(200);
  await o.rights(false);
  expect(o.deliveries()).toHaveLength(1);
});

it.each(['refund','dispute'])('commits the external %s with its audit entry', async kind => {
  const o = await order();
  o.settle();
  const action = 'managed_' + kind + '_external';
  const number = (await o.state()).order_number;
  const constraint = 'test_' + o.key;
  const remove = `ALTER TABLE public.audit_log DROP CONSTRAINT IF EXISTS ${constraint}`;
  cleanup.push(remove);
  sql(`ALTER TABLE public.audit_log ADD CONSTRAINT ${constraint} CHECK (new_values->>'action' IS DISTINCT FROM '${action}' OR new_values->>'order_number' IS DISTINCT FROM '${number}') NOT VALID`);
  const first = (code: number) => kind === 'refund' ? o.refund('full',code) : o.dispute('needs_response',code);
  await first(500);
  expect((await o.state()).status).toBe('completed');
  await o.rights(true);
  expect((await db.from(kind === 'refund' ? 'payment_refunds' : 'payment_disputes').select('*').eq('transaction_id',o.id).throwOnError()).data).toEqual([]);
  sql(remove);
  cleanup.pop();
  await first(200);
  if (kind === 'refund') await o.refund('failed');
  else await o.dispute('won');
  const stripe_id = kind === 'refund' ? 're_' + o.key + 'full' : 'du_' + o.key;
  expect(await o.audit()).toEqual((kind === 'refund' ? ['succeeded','failed'] : ['needs_response','won']).map(status =>
    ({ performed_by: null, new_values: { action, order_number: number, stripe_id, amount: 50000, currency: 'PLN', status } })));
});

it.each(['direct','managed'] as const)('leaves the buyer request pending after a Stripe Dashboard refund for %s', async mode => {
  const o = await order(mode);
  o.settle();
  await db.from('refund_requests').insert({ transaction_id: o.id, customer_email: o.email, product_id: o.main, requested_amount: 500, currency: 'PLN' }).throwOnError();
  await o.refund('full');
  expect((await db.from('refund_requests').select('status').eq('transaction_id',o.id).single().throwOnError()).data.status).toBe('pending');
  if (mode === 'direct') {
    expect(await o.audit()).toEqual([]);
    expect(o.deliveries()[0]).toMatchObject({ data: { payment: { amount: 50000, currency: 'PLN', salesMode: 'direct', documentIssuer: 'shop',
      taxLiability: null, presentmentAmount: null, presentmentCurrency: null } } });
  }
});

it.each(['api','panel'])('issues one managed refund from %s with one slot', async source => {
  const o = await order();
  o.settle();
  stub.slot.mockResolvedValueOnce({ allowed: true }).mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
  stub.refunds.mockResolvedValue({ data: [] });
  stub.create.mockImplementation(async ({ metadata }) => {
    const refund = { ...samples.first, id: 're_' + o.key, metadata };
    stub.refunds.mockResolvedValue({ data: [refund] });
    return refund;
  });
  const issue = async (key: string) => {
    if (source === 'panel') return processRefund({ transactionId: o.id, amount: 10000, idempotencyKey: key });
    const res = await apiRefund(new NextRequest('http://localhost/api/v1/payments/' + o.id + '/refund', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ amount: 10000 }),
    }), { params: Promise.resolve({ id: o.id }) });
    return { success: res.ok, status: res.status };
  };
  expect(await issue(o.key)).toMatchObject({ success: true });
  expect(await issue(o.key)).toMatchObject({ success: true });
  expect(await issue(uuid())).toMatchObject(source === 'api' ? { status: 429 } : { errorCode: 'rate_limited' });
  expect(stub.slot).toHaveBeenCalledTimes(2);
  expect(stub.slot.mock.calls[0].slice(0,2)).toEqual(source === 'api' ? ['admin_refund',10] : ['panel_refund',50]);
  expect(stub.create).toHaveBeenCalledTimes(1);
  expect(stub.create.mock.calls[0][0]).toMatchObject({ payment_intent: o.pi, amount: 10000, metadata: { sellf_instance: await getStripeInstanceId() } });
  expect(await o.audit()).toEqual([]);
  expect(o.deliveries()).toHaveLength(1);
});

it.each(['refund','dispute'])('waits for fulfillment of a paid managed order before processing a %s', async kind => {
  const o = await order();
  o.settle();
  const run = (code: number) => kind === 'refund' ? o.refund('full',code) : o.dispute('needs_response',code);
  await db.from('payment_transactions').update({ fulfillment_pending: true, tax_liability: null }).eq('id',o.id).throwOnError();
  await run(500);
  await o.rights(true);
  expect(o.deliveries()).toEqual([]);
  expect(await o.audit()).toEqual([]);
  await db.from('payment_transactions').update({ fulfillment_pending: false, tax_liability: 'stripe' }).eq('id',o.id).throwOnError();
  await run(200);
  await o.rights(false);
  expect(o.deliveries()).toMatchObject([{ data: { payment: { taxLiability: 'stripe' } } }]);
});

it.each(['partial','old','refunded'])('applies the external refund despite pending fulfillment (%s)', async scenario => {
  const o = await order();
  o.settle();
  if (scenario === 'partial') await o.refund('first',200,{ sellf_refund_source: 'admin' });
  if (scenario === 'refunded') await o.refund('full');
  if (scenario === 'old') o.charge.created -= 25 * 3600;
  await db.from('payment_transactions').update({ fulfillment_pending: true }).eq('id',o.id).throwOnError();
  expect((await o.state()).paid_at).toBeNull();
  await o.refund(scenario === 'partial' ? 'rest' : 'full');
  expect(await o.state()).toMatchObject({ status: 'refunded', refunded_amount: 50000 });
  await o.rights(false);
  await o.repeatCheckout();
  await o.rights(false);
  expect((await o.audit()).map(entry => entry.new_values.amount)).toEqual([scenario === 'partial' ? 40000 : 50000]);
});

it.each([['managed','full'], ['direct','full'], ['managed','rest'], ['direct','rest']] as const)(
  'handles an interrupted access revocation for %s %s', async (mode, step) => {
    const partial = step === 'rest';
    const control = await order(mode);
    control.settle();
    if (partial) await control.refund('first');
    await control.refund(step);
    const expected = control.deliveries().at(-1)!;
    expect(expected).toMatchObject({ data: { payment: { statusBefore: partial ? 'partially_refunded' : 'completed' } } });
    const o = await order(mode);
    o.settle();
    if (partial) await o.refund('first');
    const unavailable = createClient<import('@/types/database').Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      global: { fetch: (input, init) => new URL(input instanceof Request ? input.url : input).pathname.endsWith('/rpc/revoke_order_product_access')
        ? Promise.resolve(new Response('{"message":"temporarily unavailable"}', { status: 400 })) : fetch(input, init) },
    });
    const client = vi.spyOn(adminClients, 'createAdminClient').mockReturnValue(unavailable);
    await o.refund(step, 500);
    expect((await o.state()).status).toBe('refunded');
    expect((await db.from('user_product_access').select('id').eq('user_id',o.buyer).eq('product_id',o.main).throwOnError()).data).toHaveLength(1);
    expect(o.deliveries()).toHaveLength(Number(partial));
    client.mockRestore();
    await o.refund(step);
    await o.rights(false);
    expect(await o.audit()).toHaveLength(mode === 'managed' ? 1 + Number(partial) : 0);
    expect(o.deliveries()).toHaveLength(1 + Number(partial));
    // Compare the entire envelope, translating only fixture identities and delivery times.
    const normalize = (payload: unknown, fixture: typeof o) => JSON.parse(JSON.stringify(payload, (key, value) => {
      if (['timestamp', 'refundedAt', 'orderNumber'].includes(key) || value === (payload as { id: string }).id) return typeof value;
      if (typeof value !== 'string') return value;
      return value.replaceAll(fixture.id, '<order>').replaceAll(fixture.key, '<key>')
        .replaceAll(fixture.main, '<product>').replaceAll(fixture.buyer, '<buyer>');
    }));
    expect(normalize(o.deliveries().at(-1), o)).toEqual(normalize(expected, control));
  });

it('logs the reason for a refused managed refund without buyer details', async () => {
  const o = await order();
  o.settle();
  await db.rpc('observe_payment_refund', { p_transaction_id: o.id, p_refund_id: 're_' + o.key + 'full',
    p_amount: 10000, p_currency: 'pln', p_status: 'succeeded' }).throwOnError();
  const log = vi.spyOn(console,'error');
  await o.refund('full',500);
  expect(JSON.stringify(log.mock.calls)).toContain('Refund binding does not match');
  expect(JSON.stringify(log.mock.calls)).not.toContain(o.email);
  expect((await o.state()).status).toBe('completed');
  expect(await o.audit()).toEqual([]);
});

it('records and notifies once for simultaneous deliveries of one external refund', async () => {
  const o = await order();
  o.settle();
  const refund = { ...samples.full, id: 're_' + o.key, charge: 'ch_' + o.key, payment_intent: o.pi };
  stub.charge.mockResolvedValue({ ...o.charge, amount_refunded: 50000 });
  stub.refund.mockResolvedValue(refund);
  const body = JSON.stringify({ type: 'refund.created', created: refund.created, id: 'evt_' + o.key, data: { object: refund } });
  const send = async () => (await POST(new NextRequest('http://localhost/api/webhooks/stripe', { method: 'POST', body }))).status;
  const statuses = await Promise.all([send(), send()]);
  expect(statuses).toContain(200);
  for (const status of statuses) expect([200,500]).toContain(status);
  if (statuses.includes(500)) expect(await send()).toBe(200);
  expect(await o.state()).toMatchObject({ status: 'refunded', refunded_amount: 50000 });
  await o.rights(false);
  expect((await db.from('payment_refund_events').select('version,notified').eq('stripe_refund_id',refund.id).throwOnError()).data)
    .toEqual([{ version: 1, notified: true }]);
  expect(await o.audit()).toHaveLength(1);
  expect(o.deliveries()).toMatchObject([{ event: 'refund.issued' }]);
});

it.each(['managed','direct'] as const)('accepts a dispute on a pending %s order outside the wait condition', async mode => {
  const o = await order(mode);
  o.settle();
  if (mode === 'managed') o.charge.created -= 25 * 3600;
  await db.from('payment_transactions').update({ fulfillment_pending: true }).eq('id',o.id).throwOnError();
  expect((await o.state()).paid_at).toBeNull();
  await o.dispute('needs_response');
  await o.rights(false);
  await o.repeatCheckout();
  await o.rights(false);
  await o.dispute('won');
  await o.rights(true);
});

it.each(['main', 'bump', 'component'] as const)(
  'repairs a full direct refund after a failed revoke of %s',
  async (target) => {
    const o = await order('direct');
    vi.restoreAllMocks(); // Exercise real queue persistence for both deliveries.
    const component = uuid();
    const fn = 'fail_' + o.key;
    cleanup.push(`DROP FUNCTION IF EXISTS public.${fn}() CASCADE;
    DELETE FROM public.payment_transactions WHERE session_id='${o.cs}';
    DELETE FROM public.bundle_items WHERE bundle_product_id='${o.main}';
    DELETE FROM public.products WHERE id='${component}';`);
    if (target !== 'main') {
      await db
        .from('products')
        .insert({ id: component, name: 'Part', slug: component, price: 10, currency: 'PLN' })
        .throwOnError();
      await db.from('products').update({ is_bundle: true }).eq('id', o.main).throwOnError();
      await db
        .from('bundle_items')
        .insert({ bundle_product_id: o.main, component_product_id: component })
        .throwOnError();
      await db
        .from('order_bumps')
        .insert({ main_product_id: o.main, bump_product_id: o.bump, bump_price: 100, bump_title: 'Extra' })
        .throwOnError();
    }
    const amount = target === 'main' ? 40000 : 50000;
    const paid = await db
      .rpc('process_stripe_payment_completion_with_bump', {
        session_id_param: o.cs,
        product_id_param: o.main,
        customer_email_param: o.email,
        user_id_param: o.buyer,
        amount_total: amount,
        currency_param: 'PLN',
        stripe_payment_intent_id: o.pi,
        bump_product_ids_param: target === 'main' ? [] : [o.bump],
      })
      .throwOnError();
    expect(paid.data, JSON.stringify(paid.data)).toMatchObject({ success: true });
    const tx = (await db.from('payment_transactions').select('*').eq('session_id', o.cs).single().throwOnError()).data;
    await db
      .from('issued_licenses')
      .insert({
        seller_id: o.admin,
        original_seller_id: o.admin,
        product_id: o.main,
        email: o.email,
        order_id: o.pi,
        kid: o.key,
        license_key: 'test-' + o.key,
      })
      .throwOnError();
    const rights = async () =>
      (
        await db
          .from('user_product_access')
          .select('product_id')
          .eq('user_id', o.buyer)
          .or('access_expires_at.is.null,access_expires_at.gt.now')
          .throwOnError()
      ).data.map((row) => row.product_id);
    expect(await rights()).toHaveLength(target === 'main' ? 1 : 3);
    const blocked = target === 'component' ? component : o[target];
    const refund = { ...samples.full, amount, id: 're_' + o.key, charge: o.charge.id, payment_intent: o.pi };
    const charge = { ...o.charge, amount, amount_refunded: amount, refunds: { data: [refund] } };
    stub.charge.mockResolvedValue(charge);
    stub.refund.mockResolvedValue(refund);
    const body = JSON.stringify({
      type: 'charge.refunded',
      created: 1797857300,
      id: 'evt_' + o.key,
      data: { object: charge },
    });
    const deliver = () => POST(new NextRequest('http://localhost/api/webhooks/stripe', { method: 'POST', body }));
    sql(`CREATE FUNCTION public.${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'temporary failure'; END $$;
    CREATE TRIGGER ${fn} BEFORE DELETE OR UPDATE ON public.user_product_access FOR EACH ROW
    WHEN (OLD.user_id='${o.buyer}' AND OLD.product_id='${blocked}') EXECUTE FUNCTION public.${fn}();`);
    try {
      expect((await deliver()).status).toBe(500);
      expect(await rights()).toContain(blocked);
      expect(
        (await db.from('payment_transactions').select('status').eq('id', tx.id).single().throwOnError()).data.status,
      ).toBe('refunded');
    } finally {
      sql(`DROP FUNCTION public.${fn}() CASCADE`);
    }
    expect((await deliver()).status).toBe(200);
    expect(await rights()).toEqual([]);
    expect(
      (await db.from('issued_licenses').select('revocation_reason').eq('order_id', o.pi).single().throwOnError()).data
        .revocation_reason,
    ).toBe('refund');
    expect(
      (await db.from('payment_refunds').select('version').eq('transaction_id', tx.id).throwOnError()).data,
    ).toEqual([{ version: 1 }]);
    const logs = await db.from('webhook_logs').select('event_type').eq('endpoint_id', o.endpoint).throwOnError();
    expect(logs.data).toEqual([{ event_type: 'refund.issued' }]);
  },
);
