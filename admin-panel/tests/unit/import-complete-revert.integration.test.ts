/**
 * Completing and reverting a history import batch (W421): complete_import_batch closes a batch once and queues one
 * import.completed event; revert_import_batch removes everything the batch created in one transaction, or refuses
 * with the list of what was built on it (import_revert_blockers); the accounts the batch created are listed for
 * deletion or kept when they hold anything else. Also the report (each item once) and the item trail.
 * Each case runs in a rolled-back transaction against the local stack.
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W421: import complete/revert)
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { getTestDatabaseContainer } from '../helpers/database-container';

const ids = {
  admin: 'e4210000-0000-4000-a000-000000000001',
  anna: 'e4210000-0000-4000-a000-000000000002',
  jan: 'e4210000-0000-4000-a000-000000000003',
  idle: 'e4210000-0000-4000-a000-000000000004',
  course: 'e4210000-0000-4000-a000-000000000005',
  recording: 'e4210000-0000-4000-a000-000000000006',
  batch: 'e4210000-0000-4000-a000-000000000007',
  other: 'e4210000-0000-4000-a000-000000000008',
};
const source = 'w421test';
const annaEmail = 'w421-anna@example.com';
const janEmail = 'w421-jan@example.com';
const marker = (ref: string) => JSON.stringify({ sellf_import: { batch: ids.batch, source, ref } });

/** Admin; Anna and an idle account created by the batch, Jan an existing customer; two products; an open batch. */
const fixture = `
  INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data) VALUES
    ('${ids.admin}','w421-admin@example.com',now(),'{}'),
    ('${ids.anna}','${annaEmail}',now(),'${marker('c-1')}'),
    ('${ids.jan}','${janEmail}',now(),'{}'),
    ('${ids.idle}','w421-idle@example.com',now(),'${marker('c-9')}');
  INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}') ON CONFLICT DO NOTHING;
  INSERT INTO public.products(id,name,slug,price,currency) VALUES
    ('${ids.course}','W421 course','w421-course',199,'PLN'),('${ids.recording}','W421 recording','w421-recording',49,'PLN');
  INSERT INTO public.import_batches(id,source_system,label,status,created_by) VALUES
    ('${ids.batch}','${source}','Woo 2026','open','${ids.admin}'),('${ids.other}','${source}',NULL,'open','${ids.admin}');
  CREATE TEMP TABLE marks AS SELECT (SELECT count(*) FROM public.business_events) AS events;`;

function run(body: string): string {
  const sql = `BEGIN;
    SET LOCAL request.jwt.claims='{"role":"service_role"}';
    ${fixture}
    ${body}
    ROLLBACK;`;
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

const order = (ref: string, extra: Record<string, unknown> = {}) => ({
  kind: 'order', ref, email: annaEmail, placed_at: '2026-03-12T10:15:00Z', currency: 'PLN', total: 19900, status: 'paid',
  lines: [{ product: 'w421-course', unit_price: 19900 }], ...extra,
});
/** Anna (customer, an order with invoice, attribution and access), Jan's access on its own, and a plain order o-2. */
const items = [
  { kind: 'customer', ref: 'c-1', email: annaEmail },
  order('o-1', {
    invoice: { provider: 'fakturownia', provider_domain: 'w421.fakturownia.pl', number: 'FV 1/2026', view_url: 'https://w421.fakturownia.pl/invoice/1' },
    attribution: { consent: 'analytics', last: { source: 'newsletter', medium: 'email' } },
    access: [{ product: 'w421-course', granted_at: '2026-03-12T10:16:40Z' }],
  }),
  order('o-2', { placed_at: '2026-05-02T08:00:00Z', currency: 'EUR', total: 4900, lines: [{ product: 'w421-recording', unit_price: 4900 }] }),
  { kind: 'access', ref: 'a-1', email: janEmail, product: 'w421-recording', granted_at: '2025-01-01T00:00:00Z' },
];
const importAll = (batch = ids.batch, list: unknown[] = items) =>
  `SELECT 'I:'||public.import_history_items('${batch}', $items$${JSON.stringify(list)}$items$::jsonb, false)::text;`;
const tx = (ref: string) => `(SELECT t.id FROM public.payment_transactions t WHERE t.source_system='${source}' AND t.source_ref='${ref}')`;
const tagged = (out: string, tag: string) => out.split('\n').filter(line => line.startsWith(`${tag}:`)).map(line => JSON.parse(line.slice(tag.length + 1)));
const complete = (batch = ids.batch) => `SELECT 'C:'||public.complete_import_batch('${batch}', '${ids.admin}')::text;`;
const revert = (batch = ids.batch) => `SELECT 'R:'||public.revert_import_batch('${batch}', '${ids.admin}')::text;`;
const blockers = (batch = ids.batch) => `SELECT 'B:'||public.import_revert_blockers('${batch}')::text;`;
const assert = (condition: string, message: string) =>
  `DO $test$ BEGIN IF (${condition}) IS DISTINCT FROM true THEN RAISE EXCEPTION '${message}'; END IF; END $test$;`;
const newEvents = `(SELECT count(*) FROM public.business_events) - (SELECT events FROM marks)`;

interface Blocker { kind: string; id: string }

describe('complete_import_batch', () => {
  it('closes the batch with its summary and queues exactly one import.completed with everything a receiver needs', () => {
    const out = run(`${importAll()}
      ${complete()}
      ${complete()}
      ${assert(`(SELECT status='completed' AND completed_at IS NOT NULL AND summary ? 'totals' FROM public.import_batches WHERE id='${ids.batch}')`, 'Batch completed with its summary')}
      ${assert(`${newEvents}=1`, 'One event for the batch, also after a repeat')}
      ${assert(`(SELECT count(*) FROM public.audit_log a WHERE a.new_values->>'action'='import_batch_complete' AND a.new_values->>'batch_id'='${ids.batch}'
        AND a.performed_by='${ids.admin}')=1`, 'One audit entry')}
      SELECT 'E:'||jsonb_build_object('type', e.event_type, 'key', e.deduplication_key, 'product', e.product_id, 'payload', e.payload)::text
      FROM public.business_events e WHERE e.event_type='import.completed' AND e.payload->'import'->>'id'='${ids.batch}';`);
    const [first, repeat] = tagged(out, 'C');
    expect(first).toMatchObject({ status: 'completed', completed_now: true });
    expect(repeat).toMatchObject({ status: 'completed', completed_now: false });
    const [event] = tagged(out, 'E');
    expect(event).toMatchObject({ type: 'import.completed', key: `import.completed:${ids.batch}`, product: null });
    expect(event.payload).toMatchObject({
      amountUnit: 'minor', actor: { type: 'user', id: ids.admin }, occurredAt: expect.any(String),
      import: {
        id: ids.batch, sourceSystem: source, label: 'Woo 2026', status: 'completed', createdAt: expect.any(String), completedAt: expect.any(String),
        counts: {
          customer: { created: 1, unchanged: 0, conflict: 0, invalid: 0 }, order: { created: 2, unchanged: 0, conflict: 0, invalid: 0 },
          access: { created: 1, unchanged: 0, conflict: 0, invalid: 0 },
        },
        unidentified: 0,
        totals: [{ currency: 'EUR', orders: 1, amount: 4900, refunded: 0 }, { currency: 'PLN', orders: 1, amount: 19900, refunded: 0 }],
      },
    });
    expect(new Date(event.payload.import.placedFrom).toISOString()).toBe('2026-03-12T10:15:00.000Z');
    expect(new Date(event.payload.import.placedTo).toISOString()).toBe('2026-05-02T08:00:00.000Z');
  });

  it('refuses a reverted batch (55000) and an unknown one (P0002)', () => {
    expect(() => run(`${revert()} ${complete()}`)).toThrow(/batch_reverted/);
    expect(() => run(complete('e4210000-0000-4000-a000-0000000000ff'))).toThrow(/batch_not_found/);
  });
});

describe('import report', () => {
  it('counts each item of a batch once, whatever the repeats, and invalid items without kind or ref apart', () => {
    const out = run(`${importAll(ids.batch, items.slice(0, 2))}
      ${importAll(ids.batch, items.slice(0, 2))}
      ${importAll(ids.batch, [order('o-9', { total: 1 }), order('o-9', { total: 1 }), { kind: 'refund', ref: 'x' }, { kind: 'order', ref: '' }])}
      SELECT 'P:'||public.import_batch_report('${ids.batch}')::text;`);
    const [report] = tagged(out, 'P');
    expect(report.counts).toEqual({
      customer: { created: 1, unchanged: 0, conflict: 0, invalid: 0 }, order: { created: 1, unchanged: 0, conflict: 0, invalid: 2 },
      access: { created: 0, unchanged: 0, conflict: 0, invalid: 0 },
    });
    expect(report.unidentified).toBe(1);
  });

  it('records an item without a valid kind or ref in the trail, and answers an imported item the API refused on repeat unchanged', () => {
    const out = run(`${importAll(ids.batch, items.slice(0, 2))}
      SELECT 'I:'||public.import_history_items('${ids.batch}', $items$${JSON.stringify([{ kind: 'refund', ref: 'x' }, items[1], items[0]])}$items$::jsonb, false,
        '["invalid_item", "invalid_order_details", null]'::jsonb)::text;
      SELECT 'T:'||jsonb_agg(jsonb_build_object('kind', kind, 'ref', source_ref, 'outcome', outcome, 'code', error_code) ORDER BY id)::text
      FROM public.import_items WHERE batch_id='${ids.batch}';`);
    const [, answer] = tagged(out, 'I');
    expect(answer.results.map((r: { outcome: string; error_code?: string }) => [r.outcome, r.error_code ?? null]))
      .toEqual([['invalid', 'invalid_item'], ['unchanged', null], ['unchanged', null]]);
    expect(answer.results[1].target_id).toEqual(expect.any(String));
    const [trail] = tagged(out, 'T');
    // The trail is in processing order: a batch records its customers first (their language reaches its orders).
    expect(trail.slice(2)).toEqual([
      { kind: 'customer', ref: 'c-1', outcome: 'unchanged', code: null },
      { kind: null, ref: 'x', outcome: 'invalid', code: 'invalid_item' },
      { kind: 'order', ref: 'o-1', outcome: 'unchanged', code: null },
    ]);
  });

  it('answers a refused repeat of an imported item unchanged even when its content changed (the API reshapes refused items)', () => {
    const changed = { ...items[1], total: 29900, lines: [{ product: 'w421-course', unit_price: 29900 }] };
    const out = run(`${importAll(ids.batch, items.slice(0, 2))}
      SELECT 'I:'||public.import_history_items('${ids.batch}', $items$${JSON.stringify([changed])}$items$::jsonb, false, '["invalid_order_details"]'::jsonb)::text;`);
    const [, answer] = tagged(out, 'I');
    expect(answer.results).toEqual([expect.objectContaining({ ref: 'o-1', outcome: 'unchanged', target_id: expect.any(String) })]);
  });
});

describe('revert_import_batch', () => {
  it('removes every row the batch wrote in one go, emits nothing and lists the accounts to delete or keep', () => {
    const out = run(`${importAll()}
      ${complete()}
      CREATE TEMP TABLE written AS
        SELECT 'payment_transactions' AS tbl, t.id FROM public.payment_transactions t WHERE t.import_batch_id='${ids.batch}'
        UNION ALL SELECT 'payment_line_items', l.id FROM public.payment_line_items l JOIN public.payment_transactions t ON t.id=l.transaction_id WHERE t.import_batch_id='${ids.batch}'
        UNION ALL SELECT 'invoices', i.id FROM public.invoices i JOIN public.payment_transactions t ON t.id=i.transaction_id WHERE t.import_batch_id='${ids.batch}'
        UNION ALL SELECT 'purchase_attribution', a.transaction_id FROM public.purchase_attribution a JOIN public.payment_transactions t ON t.id=a.transaction_id WHERE t.import_batch_id='${ids.batch}'
        UNION ALL SELECT 'user_product_access', a.id FROM public.user_product_access a WHERE a.grant_source='import' AND a.user_id IN ('${ids.anna}','${ids.jan}');
      SELECT 'W:'||jsonb_object_agg(tbl, n)::text FROM (SELECT tbl, count(*) n FROM written GROUP BY tbl) c;
      ${revert()}
      SELECT 'L:'||jsonb_build_object(
        'payment_transactions', (SELECT count(*) FROM public.payment_transactions WHERE id IN (SELECT id FROM written) OR import_batch_id='${ids.batch}'),
        'payment_line_items', (SELECT count(*) FROM public.payment_line_items WHERE id IN (SELECT id FROM written)),
        'invoices', (SELECT count(*) FROM public.invoices WHERE id IN (SELECT id FROM written)),
        'purchase_attribution', (SELECT count(*) FROM public.purchase_attribution WHERE transaction_id IN (SELECT id FROM written)),
        'user_product_access', (SELECT count(*) FROM public.user_product_access WHERE id IN (SELECT id FROM written)),
        'import_items', (SELECT count(*) FROM public.import_items WHERE batch_id='${ids.batch}'))::text;
      ${assert(`(SELECT status='reverted' AND reverted_at IS NOT NULL FROM public.import_batches WHERE id='${ids.batch}')`, 'Batch reverted')}
      ${assert(`${newEvents}=1`, 'Only the import.completed of the completion: no access.revoked or other event from the revert')}
      ${assert(`(SELECT count(*) FROM public.audit_log a WHERE a.new_values->>'action'='import_batch_revert' AND a.new_values->>'batch_id'='${ids.batch}'
        AND a.performed_by='${ids.admin}')=1`, 'One audit entry for the revert')}
      ${revert()}`);
    const [written] = tagged(out, 'W');
    expect(written).toEqual({ payment_transactions: 2, payment_line_items: 2, invoices: 1, purchase_attribution: 1, user_product_access: 2 });
    const [left] = tagged(out, 'L');
    expect(left).toEqual({ payment_transactions: 0, payment_line_items: 0, invoices: 0, purchase_attribution: 0, user_product_access: 0, import_items: 0 });
    const [answer, repeat] = tagged(out, 'R');
    expect(answer).toMatchObject({ reverted: true, already_reverted: false, blockers: [], removed: { orders: 2, access: 2, invoices: 1, items: 4 } });
    const accounts = (list: { id: string; action: string; reason?: string }[]) => Object.fromEntries(list.map(a => [a.id, [a.action, a.reason ?? null]]));
    expect(accounts(answer.accounts)).toEqual({ [ids.anna]: ['delete', null], [ids.idle]: ['delete', null] });
    expect(repeat).toMatchObject({ reverted: true, already_reverted: true, blockers: [] });
    expect(accounts(repeat.accounts)).toEqual({ [ids.anna]: ['delete', null], [ids.idle]: ['delete', null] });
  });

  it('keeps an account the batch created that holds something from outside the batch (e.g. a claimed guest purchase), without blocking', () => {
    const out = run(`${importAll()}
      INSERT INTO public.user_product_access(user_id,product_id,access_granted_at,grant_source) VALUES('${ids.idle}','${ids.course}',now(),'purchase');
      ${revert()}
      ${assert(`EXISTS(SELECT 1 FROM public.user_product_access WHERE user_id='${ids.idle}' AND product_id='${ids.course}')`, 'Access from outside the batch stays')}`);
    const [answer] = tagged(out, 'R');
    expect(answer.reverted).toBe(true);
    expect(answer.accounts).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: ids.idle, action: 'retain', reason: 'has_data_outside_import' }),
      expect.objectContaining({ id: ids.anna, action: 'delete' }),
    ]));
  });

  it('keeps an account the batch created that has a Stripe customer or subscription checkout answers (both go with a deleted account)', () => {
    const out = run(`${importAll()}
      INSERT INTO public.stripe_customers(user_id,stripe_customer_id) VALUES('${ids.idle}','cus_w421');
      INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data)
        VALUES('e4210000-0000-4000-a000-000000000009','w421-sub@example.com',now(),'${marker('c-8')}');
      INSERT INTO public.subscription_checkout_fields(user_id,reference,stripe_object_id,product_id,custom_field_values)
        VALUES('e4210000-0000-4000-a000-000000000009','w421-ref','sub_w421','${ids.course}','{}');
      ${revert()}`);
    const [answer] = tagged(out, 'R');
    const reasons = Object.fromEntries((answer.accounts as { id: string; action: string; reason?: string }[]).map(a => [a.id, `${a.action}:${a.reason ?? ''}`]));
    expect(reasons).toEqual({ [ids.anna]: 'delete:', [ids.idle]: 'retain:has_data_outside_import', 'e4210000-0000-4000-a000-000000000009': 'retain:has_data_outside_import' });
  });

  it('removes only its own access: an access of the same buyer and product imported later by another batch stays', () => {
    const out = run(`${importAll()}
      DELETE FROM public.user_product_access WHERE user_id='${ids.anna}' AND product_id='${ids.course}';
      ${importAll(ids.other, [{ kind: 'access', ref: 'a-later', email: annaEmail, product: 'w421-course', granted_at: '2026-06-01T00:00:00Z' }])}
      CREATE TEMP TABLE later AS SELECT a.id FROM public.user_product_access a WHERE a.user_id='${ids.anna}' AND a.product_id='${ids.course}';
      ${blockers()}
      ${revert()}
      ${assert(`(SELECT count(*) FROM public.user_product_access WHERE id IN (SELECT id FROM later))=1`, 'The other batch access stays')}`);
    expect(tagged(out, 'B')).toEqual([[]]);
    const [answer] = tagged(out, 'R');
    expect(answer).toMatchObject({ reverted: true, removed: { orders: 2, access: 1 } });
  });

  const blockedBy = (setup: string): Blocker[] => {
    const out = run(`${importAll()}
      ${setup}
      ${blockers()}
      ${revert()}
      ${assert(`(SELECT status='open' FROM public.import_batches WHERE id='${ids.batch}')`, 'A refused revert changes nothing')}
      ${assert(`(SELECT count(*) FROM public.payment_transactions WHERE import_batch_id='${ids.batch}')=2`, 'Orders stay')}`);
    const [listed] = tagged(out, 'B');
    const [answer] = tagged(out, 'R');
    expect(answer.reverted).toBe(false);
    expect(answer.blockers).toEqual(listed);
    return (answer.blockers as Blocker[]).map(b => ({ kind: b.kind, id: b.id }));
  };

  it('refuses when an imported order changed after the import', () => {
    expect(blockedBy(`UPDATE public.payment_transactions SET status='partially_refunded', refunded_amount=900 WHERE id=${tx('o-2')};`))
      .toEqual([{ kind: 'order_changed', id: expect.any(String) }]);
  });

  it('refuses when a refund was recorded for an imported order', () => {
    expect(blockedBy(`INSERT INTO public.transfer_refunds(transaction_id,amount,currency,request_tag,status_after,total_refunded_after) VALUES(${tx('o-2')},900,'EUR','w421-refund','partially_refunded',900);`))
      .toEqual([{ kind: 'order_refunded', id: expect.any(String) }]);
  });

  it('refuses when the buyer asked for a refund', () => {
    expect(blockedBy(`INSERT INTO public.refund_requests(transaction_id,customer_email,requested_amount,currency) VALUES(${tx('o-2')},'${annaEmail}',49,'EUR');`))
      .toEqual([{ kind: 'order_refund_requested', id: expect.any(String) }]);
  });

  it('refuses when Sellf invoiced an imported order (the invoice the import brought is the batch\'s own)', () => {
    expect(blockedBy(`INSERT INTO public.invoices(transaction_id,provider,external_key,provider_domain) VALUES(${tx('o-2')},'fakturownia','w421-manual','w421.fakturownia.pl');`))
      .toEqual([{ kind: 'order_invoiced', id: expect.any(String) }]);
  });

  it('refuses when an imported order is disputed', () => {
    expect(blockedBy(`INSERT INTO public.payment_disputes(stripe_dispute_id,transaction_id,status,previous_payment_status,suspended_at)
      VALUES('dp_w421',${tx('o-2')},'needs_response','completed',now());`))
      .toEqual([{ kind: 'order_disputed', id: expect.any(String) }]);
  });

  it('refuses when a license was issued for an imported order or access', () => {
    expect(blockedBy(`INSERT INTO public.issued_licenses(product_id,email,user_id,order_id,kid,license_key,original_seller_id)
      VALUES('${ids.course}','${annaEmail}','${ids.anna}',${tx('o-1')}::text,'w421kid','w421-key','${ids.admin}');`))
      .toEqual([{ kind: 'license_issued', id: expect.any(String) }]);
  });

  it('refuses when an imported access changed after the import', () => {
    expect(blockedBy(`UPDATE public.user_product_access SET version=version+1 WHERE user_id='${ids.jan}' AND product_id='${ids.recording}';`))
      .toEqual([{ kind: 'access_changed', id: expect.any(String) }]);
  });

  it('refuses when an account the batch created has signed in', () => {
    expect(blockedBy(`UPDATE auth.users SET last_sign_in_at=now() WHERE id='${ids.anna}';`))
      .toEqual([{ kind: 'account_signed_in', id: ids.anna }]);
  });

  it('lists no blockers for an untouched batch', () => {
    const out = run(`${importAll()} ${blockers()}`);
    expect(tagged(out, 'B')).toEqual([[]]);
  });

  it('runs only for the service role (42501)', () => {
    const retention = `SELECT public.import_account_retention('${ids.anna}');`;
    for (const call of [complete(), revert(), blockers(), retention]) {
      expect(() => run(`SET LOCAL ROLE authenticated; ${call}`)).toThrow(/permission denied/);
      for (const role of ['authenticated', 'anon']) {
        expect(() => run(`SET LOCAL request.jwt.claims='{"role":"${role}"}'; ${call}`)).toThrow(/Service role required/);
      }
    }
  });
});
