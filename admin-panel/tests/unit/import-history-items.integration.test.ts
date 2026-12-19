/**
 * import_history_items records a previous shop's customers, orders and access in the same rows and shapes
 * as a purchase made in Sellf (order, lines, checkout module details, custom answers, invoice, attribution,
 * access terms), repeats without duplicating, and starts nothing: no business event, no seat, no mail.
 * Each case runs in a rolled-back transaction against the local stack.
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W415: import RPC)
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

const ids = {
  admin: 'e4150000-0000-4000-a000-000000000001',
  buyer: 'e4150000-0000-4000-a000-000000000002',
  holder: 'e4150000-0000-4000-a000-000000000003',
  course: 'e4150000-0000-4000-a000-000000000004',
  recording: 'e4150000-0000-4000-a000-000000000005',
  workshop: 'e4150000-0000-4000-a000-000000000006',
  plan: 'e4150000-0000-4000-a000-000000000007',
  session: 'e4150000-0000-4000-a000-000000000008',
  batch: 'e4150000-0000-4000-a000-000000000009',
  batch2: 'e4150000-0000-4000-a000-00000000000a',
  closed: 'e4150000-0000-4000-a000-00000000000b',
  imported: 'e4150000-0000-4000-a000-00000000000c',
};
const source = 'w415test';
const buyerEmail = 'w415-buyer@example.com';
const holderEmail = 'w415-holder@example.com';
const profile = {
  v: 1, modules: [
    { id: 'buyer', types: ['person', 'organization'] }, { id: 'recipient', for: ['organization'] },
    { id: 'phone', required: false }, { id: 'quantity', min: 1, max: 10, mode: 'checkout' },
    { id: 'participants', required: true, prefill_from_buyer: false },
  ],
};
const fields = [{ id: 'notes', type: 'textarea', label: 'Notes', required: false, max_length: 500 }];

/** Admin, a buyer, a buyer who already holds the recording, products (course, recording, dated workshop, plan), batches. */
const fixture = `
  INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data) VALUES
    ('${ids.admin}','w415-admin@example.com',now(),'{}'),
    ('${ids.buyer}','${buyerEmail}',now(),'{"sellf_import":{"source":"${source}","ref":"c-1"}}'),
    ('${ids.holder}','${holderEmail}',now(),'{}'),
    ('${ids.imported}','w415-imported@example.com',now(),'{}');
  INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}') ON CONFLICT DO NOTHING;
  INSERT INTO public.products(id,name,slug,price,currency,is_refundable,refund_period_days,checkout_profile,custom_checkout_fields) VALUES
    ('${ids.course}','W415 course','w415-course',199,'PLN',true,30,'${JSON.stringify(profile)}','${JSON.stringify(fields)}'),
    ('${ids.recording}','W415 recording','w415-recording',49,'PLN',false,NULL,NULL,'[]');
  INSERT INTO public.products(id,name,slug,price,currency,event_mode) VALUES('${ids.workshop}','W415 workshop','w415-workshop',300,'PLN',true);
  INSERT INTO public.products(id,name,slug,price,currency,product_type,billing_interval,billing_interval_count,recurring_price)
    VALUES('${ids.plan}','W415 plan','w415-plan',29,'PLN','subscription','month',1,29);
  INSERT INTO public.product_sessions(id,product_id,starts_at,title,capacity) VALUES('${ids.session}','${ids.workshop}','2027-01-15T09:00:00Z','January group',10);
  INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,grant_source) VALUES('${ids.holder}','${ids.recording}',now()-interval '1 year','manual');
  INSERT INTO public.import_batches(id,source_system,status,created_by) VALUES
    ('${ids.batch}','${source}','open','${ids.admin}'),('${ids.batch2}','${source}','open','${ids.admin}'),
    ('${ids.closed}','${source}','completed','${ids.admin}');
  CREATE TEMP TABLE marks AS SELECT (SELECT count(*) FROM public.business_events) AS events, (SELECT count(*) FROM public.audit_log) AS audits;`;

function run(body: string): string {
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    ${fixture}
    ${body}
    ROLLBACK;`;
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

interface ItemResult { kind: string; ref: string; outcome: string; target_id?: string | null; order_number?: number | null; error_code?: string; access?: { product: string; outcome: string; error_code?: string }[] }
interface ImportResult { batch_id: string; dry_run: boolean; results: ItemResult[]; counts: Record<string, number> }

const call = (items: unknown[], options: { batch?: string; dryRun?: boolean } = {}) =>
  `SELECT public.import_history_items('${options.batch ?? ids.batch}', $items$${JSON.stringify(items)}$items$::jsonb, ${options.dryRun ? 'true' : 'false'});`;
/** Every RPC answer printed by a run, in order. */
const answers = (out: string): ImportResult[] => out.split('\n').filter(line => line.startsWith('{') && line.includes('"results"')).map(line => JSON.parse(line));
const assert = (condition: string, message: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;
const importedTx = (ref: string) => `(SELECT t FROM public.payment_transactions t WHERE t.source_system='${source}' AND t.source_ref='${ref}')`;
const newEvents = `(SELECT count(*) FROM public.business_events) - (SELECT events FROM marks)`;

const order = (ref: string, extra: Record<string, unknown> = {}) => ({
  kind: 'order', ref, email: buyerEmail, placed_at: '2026-03-12T10:15:00Z', paid_at: '2026-03-12T10:16:40Z',
  currency: 'PLN', total: 24800, status: 'paid', gateway: 'Tpay', provider_payment_ref: 'TR-2026-ABC',
  lines: [{ product: 'w415-course', quantity: 1, unit_price: 19900, name: 'Kurs (Woo)' }, { product: ids.recording, quantity: 1, unit_price: 4900 }],
  ...extra,
});

describe('import_history_items', () => {
  it('records an order like a purchase: one import order with its lines, dates, operator payment number and number', () => {
    const out = run(`${call([order('4512')])}
      ${assert(`(${importedTx('4512')}).payment_provider='import' AND (${importedTx('4512')}).import_batch_id='${ids.batch}'`, 'Import order with its batch')}
      ${assert(`(${importedTx('4512')}).status='completed' AND (${importedTx('4512')}).amount=24800 AND (${importedTx('4512')}).currency='PLN'`, 'Paid order and amount in minor units')}
      ${assert(`(${importedTx('4512')}).created_at='2026-03-12T10:15:00Z' AND (${importedTx('4512')}).paid_at='2026-03-12T10:16:40Z'`, 'Source dates kept')}
      ${assert(`(${importedTx('4512')}).source_gateway='Tpay' AND (${importedTx('4512')}).provider_payment_ref='TR-2026-ABC'`, 'Gateway label and operator payment number')}
      ${assert(`(${importedTx('4512')}).product_id='${ids.course}' AND (${importedTx('4512')}).user_id='${ids.buyer}'`, 'Main product and buyer account')}
      ${assert(`(${importedTx('4512')}).fulfillment_pending IS FALSE AND (${importedTx('4512')}).pricing_snapshot_version=1`, 'Nothing left to fulfil')}
      ${assert(`(SELECT array_agg(item_type::text||':'||product_id||':'||total_price||':'||product_name ORDER BY item_type) FROM public.payment_line_items
        WHERE transaction_id=(${importedTx('4512')}).id)=ARRAY['main_product:${ids.course}:199.00:Kurs (Woo)','order_bump:${ids.recording}:49.00:W415 recording']`, 'Lines in major units, first line main')}
      ${assert(`${newEvents}=0`, 'An import emits no business event')}
      ${assert(`(SELECT count(*) FROM public.audit_log a WHERE a.new_values->>'action'='import_batch_items' AND a.new_values->>'batch_id'='${ids.batch}'
        AND a.performed_by='${ids.admin}')=1`, 'One audit entry for the request')}`);
    const [answer] = answers(out);
    expect(answer.counts).toEqual({ created: 1, unchanged: 0, conflict: 0, invalid: 0 });
    expect(answer.results[0]).toMatchObject({ kind: 'order', ref: '4512', outcome: 'created' });
    expect(answer.results[0].order_number).toEqual(expect.any(Number));
  });

  it('records refunded and partially refunded orders with their refund', () => {
    expect(() => run(`${call([
      order('r-1', { status: 'refunded', refunded_at: '2026-03-20T08:00:00Z' }),
      order('r-2', { status: 'partially_refunded', refunded_total: 4900, refunded_at: '2026-03-21T08:00:00Z' }),
    ])}
      ${assert(`(${importedTx('r-1')}).status='refunded' AND (${importedTx('r-1')}).refunded_amount=24800 AND (${importedTx('r-1')}).refunded_at='2026-03-20T08:00:00Z'`, 'Full refund')}
      ${assert(`(${importedTx('r-2')}).status='partially_refunded' AND (${importedTx('r-2')}).refunded_amount=4900`, 'Partial refund')}`)).not.toThrow();
  });

  it('answers a repeated item unchanged with the same target, also from another batch, and a changed one as a conflict', () => {
    const out = run(`${call([order('4512'), { kind: 'customer', ref: 'c-1', email: buyerEmail }])}
      ${call([order('4512'), { kind: 'customer', ref: 'c-1', email: buyerEmail }], { batch: ids.batch2 })}
      ${call([order('4512', { total: 19900, lines: [{ product: 'w415-course', unit_price: 19900 }] })], { batch: ids.batch2 })}
      ${assert(`(SELECT count(*) FROM public.payment_transactions WHERE source_system='${source}')=1`, 'One order only')}
      ${assert(`(${importedTx('4512')}).amount=24800 AND (${importedTx('4512')}).import_batch_id='${ids.batch}'`, 'Nothing overwritten')}`);
    const [first, repeat, changed] = answers(out);
    expect(first.results.map(r => r.outcome)).toEqual(['created', 'created']);
    expect(first.results[1].target_id).toBe(ids.buyer);
    expect(repeat.results).toEqual([
      expect.objectContaining({ outcome: 'unchanged', target_id: first.results[0].target_id, order_number: first.results[0].order_number }),
      expect.objectContaining({ outcome: 'unchanged', target_id: ids.buyer }),
    ]);
    expect(changed.results[0]).toMatchObject({ outcome: 'conflict', error_code: 'content_differs', target_id: first.results[0].target_id });
  });

  it('answers a customer the import did not create unchanged and a missing account invalid', () => {
    const out = run(call([{ kind: 'customer', ref: 'c-2', email: holderEmail }, { kind: 'customer', ref: 'c-3', email: 'w415-nobody@example.com' },
      order('m-1', { email: 'w415-nobody@example.com' })]));
    expect(answers(out)[0].results).toEqual([
      expect.objectContaining({ outcome: 'unchanged', target_id: ids.holder }),
      expect.objectContaining({ outcome: 'invalid', error_code: 'customer_missing' }),
      expect.objectContaining({ outcome: 'invalid', error_code: 'customer_missing' }),
    ]);
  });

  it('stores checkout module details and custom answers like a purchase', () => {
    const details = {
      buyer: { v: 1, type: 'organization', company_name: 'ACME sp. z o.o.', nip: '5260250274', address: 'ul. Prosta 1', postal_code: '00-001', city: 'Warszawa', country: 'PL', needs_invoice: true },
      recipient: { v: 1, differs: false }, phone: { v: 1, value: '+48600100200' }, quantity: { v: 1, value: 2 },
      participants: { v: 1, people: [{ first_name: 'Anna', last_name: 'Nowak', email: 'anna@example.com' }, { first_name: 'Jan', last_name: 'Kowal', email: 'jan@example.com' }] },
    };
    expect(() => run(`${call([order('d-1', { total: 39800, lines: [{ product: 'w415-course', quantity: 2, unit_price: 19900 }],
      order_details: details, custom_field_values: { notes: 'Faktura na firmę' } })])}
      ${assert(`(${importedTx('d-1')}).order_details=$d$${JSON.stringify(details)}$d$::jsonb`, 'Module details stored as given, nothing missing')}
      ${assert(`(${importedTx('d-1')}).custom_field_values='{"notes":"Faktura na firmę"}'::jsonb`, 'Custom answers stored')}`)).not.toThrow();
  });

  it('refuses details and answers the product does not collect', () => {
    const out = run(call([
      order('u-1', { custom_field_values: { comment: 'x' } }),
      order('u-2', { order_details: { shipping: { v: 1 } } }),
      order('u-3', { lines: [{ product: ids.recording, unit_price: 24800 }], order_details: { phone: { v: 1, value: '+48600100200' } } }),
    ]));
    expect(answers(out)[0].results.map(r => r.error_code)).toEqual(['unknown_custom_field', 'unknown_order_detail', 'unknown_order_detail']);
  });

  it('links a line to an existing event date and reserves no seat; an unknown date is invalid', () => {
    const out = run(`${call([
      order('e-1', { total: 30000, lines: [{ product: ids.workshop, unit_price: 30000, session: '2027-01-15T10:00:00+01:00' }] }),
      order('e-2', { total: 30000, lines: [{ product: ids.workshop, unit_price: 30000, session: ids.session }] }),
      order('e-3', { total: 30000, lines: [{ product: ids.workshop, unit_price: 30000, session: '2027-02-01T09:00:00Z' }] }),
    ])}
      ${assert(`(SELECT session_id='${ids.session}' AND session_label='January group' AND session_starts_at='2027-01-15T09:00:00Z'
        FROM public.payment_line_items WHERE transaction_id=(${importedTx('e-1')}).id)`, 'Line points at the product date')}
      ${assert(`(SELECT count(*) FROM public.seat_reservations WHERE session_id='${ids.session}')=0`, 'No seat reserved')}`);
    expect(answers(out)[0].results.map(r => r.error_code ?? r.outcome)).toEqual(['created', 'created', 'session_not_found']);
  });

  it('records an invoice issued in the previous shop as issued and paid, never to be issued again', () => {
    expect(() => run(`${call([order('i-1', { invoice: { provider: 'fakturownia', provider_domain: 'acme.fakturownia.pl', provider_invoice_id: '987654',
      number: 'FV 12/03/2026', view_url: 'https://acme.fakturownia.pl/invoice/abc' } })])}
      ${assert(`(SELECT status='issued' AND payment_synced AND provider='fakturownia' AND number='FV 12/03/2026' AND provider_invoice_id='987654'
        AND view_url='https://acme.fakturownia.pl/invoice/abc' AND provider_domain='acme.fakturownia.pl'
        FROM public.invoices WHERE transaction_id=(${importedTx('i-1')}).id)`, 'Invoice stored issued and synced')}
      ${assert(`${newEvents}=0`, 'No invoice event')}`)).not.toThrow();
    const out = run(call([order('i-2', { invoice: { provider: 'wfirma', provider_domain: 'x', number: '1', view_url: 'https://x.example' } })]));
    expect(answers(out)[0].results[0]).toMatchObject({ outcome: 'invalid', error_code: 'invoice_provider_unsupported' });
  });

  it('records the source attribution with the purchase date', () => {
    const attribution = { mode: 'stored', consent: 'analytics', device_class: 'mobile',
      last: { source: 'facebook', medium: 'cpc', campaign: 'wiosna', at: '2026-03-12T09:00:00Z' }, first: { source: 'google', medium: 'organic' } };
    expect(() => run(`${call([order('a-1', { attribution })])}
      ${assert(`(SELECT kind='payment' AND last_source='facebook' AND last_medium='cpc' AND last_campaign='wiosna' AND first_source='google'
        AND consent='analytics' AND device_class='mobile' AND created_at='2026-03-12T10:15:00Z' AND user_id='${ids.buyer}' AND product_id='${ids.course}'
        FROM public.purchase_attribution WHERE transaction_id=(${importedTx('a-1')}).id)`, 'Attribution stored at the purchase date')}`)).not.toThrow();
  });

  it('grants order access with source dates and order terms, keeping existing access untouched', () => {
    const out = run(`${call([order('g-1', { access: [
      { product: 'w415-course', granted_at: '2026-03-12T10:16:40Z', expires_at: '2026-04-11T10:16:40Z' },
      { product: ids.recording, granted_at: '2026-03-12T10:16:40Z' }] }),
    order('g-2', { email: holderEmail, access: [{ product: ids.recording }] })])}
      ${assert(`(SELECT grant_source='import' AND access_granted_at='2026-03-12T10:16:40Z' AND access_expires_at='2026-04-11T10:16:40Z'
        AND expiry_notified_at=access_expires_at AND independent_access IS NULL
        FROM public.user_product_access WHERE user_id='${ids.buyer}' AND product_id='${ids.course}')`, 'Past access with source dates, announced')}
      ${assert(`(${importedTx('g-1')}).access_terms->'${ids.buyer}:${ids.course}'=public.access_order_term('2026-03-12T10:16:40+00:00',
        '2026-04-11T10:16:40+00:00',1,'2026-04-11T10:16:40+00:00',(SELECT id FROM public.user_product_access
        WHERE user_id='${ids.buyer}' AND product_id='${ids.course}'))`, 'Order term like a purchase')}
      ${assert(`(SELECT access_granted_at < now()-interval '300 days' AND grant_source='manual' FROM public.user_product_access
        WHERE user_id='${ids.holder}' AND product_id='${ids.recording}')`, 'Existing access untouched')}
      ${assert(`NOT ((${importedTx('g-2')}).access_terms ? '${ids.holder}:${ids.recording}')`, 'No order term for access the order did not grant')}
      ${assert(`${newEvents}=0`, 'No access event')}`);
    const [answer] = answers(out);
    expect(answer.results[0].access).toEqual([{ product: 'w415-course', outcome: 'created' }, { product: ids.recording, outcome: 'created' }]);
    expect(answer.results[1]).toMatchObject({ outcome: 'created', access: [{ product: ids.recording, outcome: 'conflict', error_code: 'access_exists' }] });
  });

  it('grants standalone access as independent access and refuses one the buyer already holds', () => {
    const out = run(`${call([
      { kind: 'access', ref: 'tutor-881', email: buyerEmail, product: 'w415-recording', granted_at: '2026-12-03T00:00:00Z', expires_at: '2027-01-02T00:00:00Z' },
      { kind: 'access', ref: 'tutor-882', email: holderEmail, product: 'w415-recording', granted_at: '2026-12-03T00:00:00Z' },
    ])}
      ${call([{ kind: 'access', ref: 'tutor-881', email: buyerEmail, product: 'w415-recording', granted_at: '2026-12-03T00:00:00Z', expires_at: '2027-01-02T00:00:00Z' }], { batch: ids.batch2 })}
      ${assert(`(SELECT grant_source='import' AND access_granted_at='2026-12-03T00:00:00Z' AND independent_access=jsonb_build_object('grantedAt',
        '2026-12-03T00:00:00+00:00'::timestamptz,'expiresAt','2027-01-02T00:00:00+00:00'::timestamptz,'kind','add','version',1) AND expiry_notified_at IS NULL
        FROM public.user_product_access WHERE user_id='${ids.buyer}' AND product_id='${ids.recording}')`, 'Independent access with source dates')}
      ${assert(`(SELECT target_version=1 FROM public.import_items WHERE source_system='${source}' AND kind='access' AND source_ref='tutor-881' AND outcome='created')`, 'Version kept for revert')}
      ${assert(`${newEvents}=0`, 'No access event')}`);
    const [first, repeat] = answers(out);
    expect(first.results.map(r => r.error_code ?? r.outcome)).toEqual(['created', 'access_exists']);
    expect(repeat.results[0]).toMatchObject({ outcome: 'unchanged', target_id: first.results[0].target_id });
  });

  it('refuses orders Sellf cannot record and keeps the valid ones', () => {
    const out = run(`${call([
      order('v-1', { total: 10000 }),
      order('v-2', { lines: [{ product: 'w415-course', unit_price: 12400 }, { product: 'w415-course', unit_price: 12400 }] }),
      order('v-3', { total: 2900, lines: [{ product: 'w415-plan', unit_price: 2900 }] }),
      order('v-4', { lines: [{ product: 'no-such-product', unit_price: 24800 }] }),
      order('v-5', { status: 'pending' }),
      order('v-6', { status: 'refunded', access: [{ product: 'w415-course' }] }),
      order('v-7', { access: [{ product: ids.workshop }] }),
      order('v-8', { placed_at: 'yesterday' }), order('v-10', { placed_at: '12.03.2026' }),
      order('v-9'),
    ])}
      ${assert(`(SELECT count(*) FROM public.payment_transactions WHERE source_system='${source}')=1`, 'Only the valid order is recorded')}`);
    expect(answers(out)[0].results.map(r => r.error_code ?? r.outcome)).toEqual([
      'lines_total_mismatch', 'duplicate_product_line', 'subscription_not_supported', 'product_not_found', 'invalid_status',
      'access_on_refunded_order', 'access_not_in_order', 'invalid_value', 'invalid_value', 'created',
    ]);
  });

  it('answers a dry run exactly like a real run and keeps nothing', () => {
    const items = [order('4512', { access: [{ product: 'w415-course' }] }), { kind: 'customer', ref: 'c-1', email: buyerEmail },
      { kind: 'access', ref: 'tutor-9', email: buyerEmail, product: 'w415-recording', granted_at: '2026-01-01T00:00:00Z' }, order('v-1', { total: 1 })];
    const out = run(`${call(items, { dryRun: true })}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.payment_transactions WHERE source_system='${source}')`, 'No order kept')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.import_items WHERE source_system='${source}')`, 'No item kept')}
      ${assert(`NOT EXISTS(SELECT 1 FROM public.user_product_access WHERE user_id='${ids.buyer}')`, 'No access kept')}
      ${assert(`(SELECT count(*) FROM public.audit_log)=(SELECT audits FROM marks)`, 'No audit entry for a dry run')}
      ${call(items)}`);
    const [dry, real] = answers(out);
    expect(dry.dry_run).toBe(true);
    const outcomes = (answer: ImportResult) => answer.results.map(r => [r.outcome, r.error_code, r.access?.map(a => a.outcome)]);
    expect(outcomes(dry)).toEqual(outcomes(real));
    expect(dry.counts).toEqual(real.counts);
  });

  it('refuses a batch that is not open and lets only the service call it', () => {
    expect(() => run(call([order('c-9')], { batch: ids.closed }))).toThrow(/batch_not_open/);
    expect(() => run(`SET LOCAL ROLE authenticated; ${call([order('c-9')])}`)).toThrow(/permission denied/);
  });

  it('refuses a caller whose token is not the service role even with execute rights (42501)', () => {
    for (const role of ['authenticated', 'anon']) {
      expect(() => run(`SET LOCAL request.jwt.claims='{"role":"${role}"}'; ${call([order('c-9')])}`)).toThrow(/Service role required/);
    }
  });

  it('records an item the API refused as invalid with its code, without touching it', () => {
    const out = run(`SELECT public.import_history_items('${ids.batch}', $items$${JSON.stringify([order('x-1'), order('x-2')])}$items$::jsonb, false,
        '["invalid_order_details", null]'::jsonb);
      ${assert(`NOT EXISTS(SELECT 1 FROM public.payment_transactions WHERE source_system='${source}' AND source_ref='x-1')`, 'A refused order is not stored')}
      ${assert(`(SELECT outcome||':'||error_code FROM public.import_items WHERE source_system='${source}' AND source_ref='x-1')='invalid:invalid_order_details'`, 'The refusal is in the report')}
      ${assert(`EXISTS(SELECT 1 FROM public.payment_transactions WHERE source_system='${source}' AND source_ref='x-2')`, 'The other item is stored')}`);
    expect(answers(out)[0].results.map(r => [r.outcome, r.error_code ?? null])).toEqual([['invalid', 'invalid_order_details'], ['created', null]]);
    expect(answers(out)[0].counts).toEqual({ created: 1, unchanged: 0, conflict: 0, invalid: 1 });
  });

  it('stores lines of a zero-decimal currency without dividing the minor amount', () => {
    expect(() => run(`${call([order('jpy-1', { currency: 'JPY', total: 1500,
      lines: [{ product: 'w415-course', unit_price: 1000 }, { product: ids.recording, unit_price: 500 }] })])}
      ${assert(`(${importedTx('jpy-1')}).amount=1500 AND (${importedTx('jpy-1')}).currency='JPY'`, 'JPY total kept')}
      ${assert(`(SELECT array_agg(unit_price::text||'/'||total_price::text ORDER BY item_type) FROM public.payment_line_items
        WHERE transaction_id=(${importedTx('jpy-1')}).id)=ARRAY['1000.00/1000.00','500.00/500.00']`, 'JPY lines equal the minor amount')}`)).not.toThrow();
  });

  describe('buyer language (mails and webhooks read it from the account and the order)', () => {
    const customer = (email: string, locale: string) => ({ kind: 'customer', ref: `lang-${email}`, email, locale });
    const accountLocale = (email: string) => `(SELECT raw_user_meta_data->>'locale' FROM auth.users WHERE email='${email}')`;
    const orderLocale = (ref: string) => `(${importedTx(ref)}).metadata->>'locale'`;

    it('saves the language of a new account with its imported order', () => {
      expect(() => run(`UPDATE auth.users SET raw_user_meta_data='{"locale":"pl"}' WHERE id='${ids.buyer}';
        ${call([customer(buyerEmail, 'pl'), order('lang-1')])}
        ${assert(`${orderLocale('lang-1')}='pl'`, 'The order keeps the buyer language')}
        ${assert(`public.buyer_mail_locale('${buyerEmail}')='pl'`, 'Mails go out in the buyer language')}`)).not.toThrow();
    });

    it('sets the language of an existing account without one, also for an order listed before the customer', () => {
      expect(() => run(`${call([order('lang-2', { email: holderEmail }), customer(holderEmail, 'pl')])}
        ${assert(`${accountLocale(holderEmail)}='pl'`, 'The account gets the imported language')}
        ${assert(`${orderLocale('lang-2')}='pl'`, 'The order in the same batch keeps it')}`)).not.toThrow();
    });

    it('keeps a language the account already has', () => {
      expect(() => run(`UPDATE auth.users SET raw_user_meta_data='{"locale":"en"}' WHERE id='${ids.holder}';
        ${call([customer(holderEmail, 'pl'), order('lang-3', { email: holderEmail })])}
        ${assert(`${accountLocale(holderEmail)}='en'`, 'The account language stays')}
        ${assert(`${orderLocale('lang-3')}='en'`, 'The order follows the account')}`)).not.toThrow();
    });

    it('changes nothing in a dry run and leaves an order without a known language to the shop default', () => {
      expect(() => run(`${call([customer(holderEmail, 'pl')], { dryRun: true })}
        ${assert(`${accountLocale(holderEmail)} IS NULL`, 'A dry run sets no language')}
        ${call([order('lang-4', { email: holderEmail })])}
        ${assert(`(${importedTx('lang-4')}).metadata='{}'::jsonb`, 'No language saved without one')}`)).not.toThrow();
    });
  });
});
