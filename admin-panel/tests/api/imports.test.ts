/**
 * API integration: history import over API v1 (W417). Batches, items (with dry run), the report and the item list;
 * scopes; request limits; accounts created without any mail; checkout module values checked before the database.
 * Every case uses its own source_system, products and e-mails.
 * Run: bun run test:api (requires dev server + supabase running)
 * @see src/app/api/v1/imports/
 * @see src/lib/imports/api.ts
 */
import { randomUUID, createHash, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import { ALL_SCOPES } from '@/lib/api/scope-constants';
import { searchMessages } from '../helpers/mailpit';
import { API_URL } from './setup';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const PRE_IMPORT_SCOPES = ALL_SCOPES.filter(scope => !scope.startsWith('imports:'));

const cleanup = { keys: [] as string[], batches: [] as string[], products: [] as string[], emails: [] as string[] };

async function key(scopes: readonly string[]): Promise<string> {
  const { data: admin } = await db.from('admin_users').select('id').eq('user_id', process.env.TEST_AUTH_USER_ID!).single();
  const plaintext = `sf_test_${randomBytes(32).toString('hex')}`;
  const inserted = await db.from('api_keys').insert({
    name: `w417-${randomUUID().slice(0, 8)}`, key_prefix: plaintext.substring(0, 12), key_hash: createHash('sha256').update(plaintext).digest('hex'),
    admin_user_id: admin!.id, scopes: [...scopes], rate_limit_per_minute: 1000, is_active: true,
  }).select('id').single();
  if (inserted.error) throw inserted.error;
  cleanup.keys.push(inserted.data.id);
  return plaintext;
}

let writer: string | undefined;
const fullKey = async () => (writer ??= await key(ALL_SCOPES));

async function call(path: string, options: { method?: string; body?: unknown; raw?: string; apiKey?: string } = {}) {
  const response = await fetch(`${API_URL}/api/v1${path}`, {
    method: options.method ?? (options.body !== undefined || options.raw !== undefined ? 'POST' : 'GET'),
    headers: { authorization: `Bearer ${options.apiKey ?? await fullKey()}`, 'content-type': 'application/json' },
    body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
  return { status: response.status, json: await response.json().catch(() => ({})) as Record<string, any> };
}

const run = () => randomUUID().slice(0, 8);
async function openBatch(source: string): Promise<string> {
  const opened = await call('/imports', { body: { source_system: source, label: 'W417 test' } });
  expect(opened.status).toBe(201);
  cleanup.batches.push(opened.json.data.id);
  return opened.json.data.id;
}
async function product(slug: string, extra: Record<string, unknown> = {}): Promise<string> {
  const inserted = await db.from('products').insert({ name: `W417 ${slug}`, slug, price: 199, currency: 'PLN', is_active: false, ...extra }).select('id').single();
  if (inserted.error) throw inserted.error;
  cleanup.products.push(inserted.data.id);
  return inserted.data.id;
}
const email = (tag: string, id: string) => { const address = `w417-${tag}-${id}@example.com`; cleanup.emails.push(address); return address; };
const order = (ref: string, address: string, productId: string, extra: Record<string, unknown> = {}) => ({
  kind: 'order', ref, email: address, placed_at: '2026-03-12T10:15:00Z', currency: 'PLN', total: 19900, status: 'paid',
  lines: [{ product: productId, unit_price: 19900 }], ...extra,
});
async function account(address: string) {
  const id = (await db.rpc('find_user_id_by_email', { p_email: address })).data as string | null;
  return id ? (await db.auth.admin.getUserById(id)).data.user : null;
}

afterAll(async () => {
  const orders = (await db.from('payment_transactions').select('id').in('import_batch_id', cleanup.batches)).data?.map(row => row.id) ?? [];
  await db.from('invoices').delete().in('transaction_id', orders);
  await db.from('payment_line_items').delete().in('transaction_id', orders);
  await db.from('user_product_access').delete().in('product_id', cleanup.products);
  await db.from('payment_transactions').delete().in('id', orders);
  await db.from('import_items').delete().in('batch_id', cleanup.batches);
  await db.from('import_batches').delete().in('id', cleanup.batches);
  for (const address of cleanup.emails) {
    const user = await account(address);
    if (user) await db.auth.admin.deleteUser(user.id);
  }
  await db.from('products').delete().in('id', cleanup.products);
  await db.from('api_keys').delete().in('id', cleanup.keys);
});

describe('history import API', () => {
  it('opens a batch with its audit entry and refuses unknown fields and a malformed source system', async () => {
    const source = `w417o${run()}`;
    const opened = await call('/imports', { body: { source_system: source, label: 'Woo 2026' } });
    expect(opened.status).toBe(201);
    cleanup.batches.push(opened.json.data.id);
    expect(opened.json.data).toMatchObject({ id: expect.any(String), status: 'open', source_system: source, label: 'Woo 2026' });
    const audit = await db.from('audit_log').select('performed_by').eq('table_name', 'import_batches').eq('new_values->>batch_id', opened.json.data.id)
      .eq('new_values->>action', 'import_batch_create');
    expect(audit.data).toEqual([{ performed_by: process.env.TEST_AUTH_USER_ID }]);
    expect((await call('/imports', { body: { source_system: `w417u${run()}`, notify_webhooks: true } })).status).toBe(400);
    expect((await call('/imports', { body: { source_system: 'Woo Shop!' } })).status).toBe(400);
  });

  it('needs imports scopes: a key with every scope from before 12.2 is refused, read and write are separate', async () => {
    const batch = await openBatch(`w417s${run()}`);
    const items = { items: [{ kind: 'customer', ref: 'c-1', email: email('scope', run()) }] };
    const legacy = await key(PRE_IMPORT_SCOPES);
    expect((await call('/imports', { apiKey: legacy, body: { source_system: `w417l${run()}` } })).status).toBe(403);
    expect((await call('/imports', { apiKey: legacy })).status).toBe(403);
    expect((await call(`/imports/${batch}/items`, { apiKey: legacy, body: items })).status).toBe(403);
    const reader = await key(['imports:read']);
    expect((await call('/imports', { apiKey: reader })).status).toBe(200);
    expect((await call(`/imports/${batch}`, { apiKey: reader })).status).toBe(200);
    expect((await call(`/imports/${batch}/items`, { apiKey: reader })).status).toBe(200);
    expect((await call(`/imports/${batch}/items`, { apiKey: reader, body: items })).status).toBe(403);
    const importer = await key(['imports:write']);
    expect((await call(`/imports/${batch}`, { apiKey: importer })).status).toBe(200);
  });

  it('accepts 1–100 items, refuses 0 or 101 (400) and more than 1 MB (413), answers 404 for an unknown batch and 409 for a closed one', async () => {
    const id = run();
    const batch = await openBatch(`w417l${id}`);
    const customers = (count: number) => Array.from({ length: count }, (_, n) => ({ kind: 'customer', ref: `c-${n}`, email: `w417-limit-${id}-${n}@example.com` }));
    expect((await call(`/imports/${batch}/items`, { body: { items: [] } })).status).toBe(400);
    expect((await call(`/imports/${batch}/items`, { body: { items: customers(101) } })).status).toBe(400);
    expect((await call(`/imports/${batch}/items?dry_run=true`, { body: { items: customers(100) } })).status).toBe(200);
    expect((await call(`/imports/${batch}/items`, { raw: JSON.stringify({ items: [{ kind: 'customer', ref: 'big', email: 'w417-big@example.com', name: 'x'.repeat(1_100_000) }] }) })).status).toBe(413);
    expect((await call(`/imports/${randomUUID()}/items`, { body: { items: customers(1) } })).status).toBe(404);
    expect((await db.from('import_batches').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('id', batch)).error).toBeNull();
    const closed = await call(`/imports/${batch}/items`, { body: { items: customers(1) } });
    expect(closed.status).toBe(409);
    expect(closed.json.error.details).toEqual({ reason: ['batch_not_open'] });
    expect(await account(`w417-limit-${id}-0@example.com`)).toBeNull();
  });

  it('creates missing accounts confirmed and without any mail, imports, and answers a repeat unchanged', async () => {
    const id = run(), source = `w417a${id}`;
    const batch = await openBatch(source);
    const course = await product(`w417-course-${id}`);
    const anna = email('anna', id), jan = email('jan', id), known = email('known', id);
    const existing = await db.auth.admin.createUser({ email: known, email_confirm: true });
    expect(existing.error).toBeNull();
    const items = [
      { kind: 'customer', ref: 'c-1', email: anna, name: 'Anna Nowak', locale: 'pl' },
      order('o-1', anna, course, { total: 24800, lines: [{ product: course, unit_price: 19900 }, { product: `w417-course-${id}`, unit_price: 4900 }] }),
      { kind: 'access', ref: 'a-1', email: jan, product: course, granted_at: '2025-01-01T00:00:00Z' },
      { kind: 'customer', ref: 'c-2', email: known },
    ];
    // The second line repeats the product: invalid duplicate_product_line, while the others are stored.
    const first = await call(`/imports/${batch}/items`, { body: { items } });
    expect(first.status).toBe(200);
    expect(first.json.data.results.map((r: any) => [r.ref, r.outcome, r.error_code ?? null, r.account ?? null])).toEqual([
      ['c-1', 'created', null, 'created'], ['o-1', 'invalid', 'duplicate_product_line', 'created'], ['a-1', 'created', null, 'created'], ['c-2', 'unchanged', null, null],
    ]);
    const created = await account(anna);
    expect(created).toMatchObject({ email_confirmed_at: expect.any(String), user_metadata: expect.objectContaining({ full_name: 'Anna Nowak', locale: 'pl' }),
      app_metadata: expect.objectContaining({ sellf_import: { batch, source, ref: 'c-1' } }) });
    expect((await account(jan))?.app_metadata.sellf_import).toEqual({ batch, source, ref: 'a-1' });
    expect(first.json.data.results[0].target_id).toBe(created!.id);
    for (const address of [anna, jan]) expect(await searchMessages(address)).toEqual([]);
    expect((await db.from('auth_mail_retries').select('email').in('email', [anna, jan])).data).toEqual([]);

    const paid = await call(`/imports/${batch}/items`, { body: { items: [order('o-2', anna, course, { total: 24800, lines: [{ product: course, quantity: 2, unit_price: 12400 }] })] } });
    expect(paid.json.data.results[0]).toMatchObject({ outcome: 'created', order_number: expect.any(Number) });
    const tx = await db.from('payment_transactions').select('amount, currency, user_id, payment_provider').eq('source_system', source).eq('source_ref', 'o-2').single();
    expect(tx.data).toEqual({ amount: 24800, currency: 'PLN', user_id: created!.id, payment_provider: 'import' });

    const repeat = await call(`/imports/${batch}/items`, { body: { items: items.filter(item => item.ref !== 'o-1') } });
    expect(repeat.json.data.counts).toEqual({ created: 0, unchanged: 3, conflict: 0, invalid: 0 });
    expect(repeat.json.data.results.every((r: any) => r.account === undefined)).toBe(true);
  });

  it('finishes an interrupted run: an account created before the database call is recorded as created by the import', async () => {
    const id = run(), source = `w417i${id}`;
    const batch = await openBatch(source);
    const address = email('interrupted', id);
    const pre = await db.auth.admin.createUser({ email: address, email_confirm: true, app_metadata: { sellf_import: { batch, source, ref: 'c-9' } } });
    expect(pre.error).toBeNull();
    const answer = await call(`/imports/${batch}/items`, { body: { items: [{ kind: 'customer', ref: 'c-9', email: address }] } });
    expect(answer.json.data.results[0]).toMatchObject({ outcome: 'created', target_id: pre.data.user!.id });
    expect(answer.json.data.results[0].account).toBeUndefined();
  });

  it('dry run creates no account and keeps nothing, and says which accounts the real run creates', async () => {
    const id = run();
    const batch = await openBatch(`w417d${id}`);
    const course = await product(`w417-dry-${id}`);
    const address = email('dry', id);
    const answer = await call(`/imports/${batch}/items?dry_run=true`, { body: { items: [
      { kind: 'customer', ref: 'c-1', email: address, name: 'Dry Run' }, order('o-1', address, course),
    ] } });
    expect(answer.status).toBe(200);
    expect(answer.json.data.dry_run).toBe(true);
    expect(answer.json.data.results).toEqual([
      expect.objectContaining({ ref: 'c-1', outcome: 'created', target_id: null, account: 'would_create' }),
      expect.objectContaining({ ref: 'o-1', outcome: 'invalid', error_code: 'customer_missing', account: 'would_create' }),
    ]);
    expect(answer.json.data.counts).toEqual({ created: 1, unchanged: 0, conflict: 0, invalid: 1 });
    expect(await account(address)).toBeNull();
    expect((await db.from('import_items').select('id').eq('batch_id', batch)).data).toEqual([]);
  });

  it('checks order module values and custom answers with the checkout schemas and records a refusal in the report', async () => {
    const id = run(), source = `w417m${id}`;
    const batch = await openBatch(source);
    const course = await product(`w417-modules-${id}`, {
      checkout_profile: { v: 1, modules: [{ id: 'phone', required: false }] },
      custom_checkout_fields: [{ id: 'notes', type: 'textarea', label: 'Notes', required: false, max_length: 500 }],
    });
    const address = email('modules', id);
    const answer = await call(`/imports/${batch}/items`, { body: { items: [
      order('m-str', address, course, { modules: 'buyer: ACME' }),
      order('m-long', address, course, { custom_field_values: { notes: 'x'.repeat(3000) } }),
      order('m-raw', address, course, { order_details: { phone: { v: 1, value: '+48600100200' } } }),
      order('m-ok', address, course, { modules: { phone: '+48600100200' }, custom_field_values: { notes: 'Faktura' } }),
    ] } });
    expect(answer.status).toBe(200);
    const results = answer.json.data.results;
    expect(results.map((r: any) => [r.ref, r.outcome, r.error_code ?? null])).toEqual([
      ['m-str', 'invalid', 'invalid_order_details'], ['m-long', 'invalid', 'invalid_custom_fields'], ['m-raw', 'invalid', 'invalid_item'], ['m-ok', 'created', null],
    ]);
    expect(results[1].errors).toEqual([expect.objectContaining({ field: 'notes' })]);
    const stored = await db.from('payment_transactions').select('source_ref, order_details, custom_field_values').eq('source_system', source);
    expect(stored.data).toEqual([{ source_ref: 'm-ok', order_details: { phone: expect.objectContaining({ value: '+48600100200' }) }, custom_field_values: { notes: 'Faktura' } }]);
    const report = await db.from('import_items').select('source_ref, outcome, error_code').eq('batch_id', batch).order('id');
    expect(report.data).toEqual([
      { source_ref: 'm-str', outcome: 'invalid', error_code: 'invalid_order_details' }, { source_ref: 'm-long', outcome: 'invalid', error_code: 'invalid_custom_fields' },
      { source_ref: 'm-raw', outcome: 'invalid', error_code: 'invalid_item' }, { source_ref: 'm-ok', outcome: 'created', error_code: null },
    ]);
  });

  it('reports the batch (outcomes, totals per currency, date range) and lists its items filtered and paged', async () => {
    const id = run();
    const batch = await openBatch(`w417r${id}`);
    const course = await product(`w417-report-${id}`);
    const address = email('report', id);
    await call(`/imports/${batch}/items`, { body: { items: [
      { kind: 'customer', ref: 'c-1', email: address },
      order('o-1', address, course, { placed_at: '2026-01-05T08:00:00Z' }),
      order('o-2', address, course, { placed_at: '2026-02-07T08:00:00Z', status: 'partially_refunded', refunded_total: 9900 }),
      order('o-bad', address, course, { total: 1 }),
    ] } });
    const report = await call(`/imports/${batch}`);
    expect(report.status).toBe(200);
    expect(report.json.data).toMatchObject({
      id: batch, status: 'open',
      counts: { customer: { created: 1, unchanged: 0, conflict: 0, invalid: 0 }, order: { created: 2, unchanged: 0, conflict: 0, invalid: 1 }, access: { created: 0, unchanged: 0, conflict: 0, invalid: 0 } },
      totals: [{ currency: 'PLN', orders: 2, amount: 39800, refunded: 9900 }],
    });
    expect(new Date(report.json.data.placed_from).toISOString()).toBe('2026-01-05T08:00:00.000Z');
    expect(new Date(report.json.data.placed_to).toISOString()).toBe('2026-02-07T08:00:00.000Z');
    expect((await call(`/imports/${randomUUID()}`)).status).toBe(404);

    const list = await call('/imports?limit=100');
    expect(list.json.data.map((b: any) => b.id)).toContain(batch);
    const invalid = await call(`/imports/${batch}/items?outcome=invalid&kind=order`);
    expect(invalid.json.data.map((r: any) => [r.ref, r.error_code])).toEqual([['o-bad', 'lines_total_mismatch']]);
    const firstPage = await call(`/imports/${batch}/items?kind=order&limit=1`);
    expect(firstPage.json.pagination.has_more).toBe(true);
    const secondPage = await call(`/imports/${batch}/items?kind=order&limit=1&cursor=${firstPage.json.pagination.next_cursor}`);
    expect([firstPage.json.data[0].ref, secondPage.json.data[0].ref]).toEqual(['o-1', 'o-2']);
    expect((await call(`/imports/${batch}/items?cursor=nope`)).status).toBe(400);
  });
});
