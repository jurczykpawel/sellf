/**
 * API integration: completing and reverting a history import batch (W421). complete queues exactly one
 * import.completed per batch; revert removes the batch or answers 409 with what blocks it (the same list GET
 * /imports/:id shows as revert_blockers) and deletes the accounts the batch created unless they hold anything else.
 * Every case uses its own source_system, products and e-mails.
 * Run: bun run test:api (requires dev server + supabase running)
 * @see src/app/api/v1/imports/[id]/complete/route.ts
 * @see src/app/api/v1/imports/[id]/revert/route.ts
 */
import { randomUUID, createHash, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';
import { ALL_SCOPES } from '@/lib/api/scope-constants';
import { API_URL } from './setup';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const cleanup = { keys: [] as string[], batches: [] as string[], products: [] as string[], emails: [] as string[], orders: [] as string[] };

async function key(scopes: readonly string[]): Promise<string> {
  const { data: admin } = await db.from('admin_users').select('id').eq('user_id', process.env.TEST_AUTH_USER_ID!).single();
  const plaintext = `sf_test_${randomBytes(32).toString('hex')}`;
  const inserted = await db.from('api_keys').insert({
    name: `w421-${randomUUID().slice(0, 8)}`, key_prefix: plaintext.substring(0, 12), key_hash: createHash('sha256').update(plaintext).digest('hex'),
    admin_user_id: admin!.id, scopes: [...scopes], rate_limit_per_minute: 1000, is_active: true,
  }).select('id').single();
  if (inserted.error) throw inserted.error;
  cleanup.keys.push(inserted.data.id);
  return plaintext;
}

let writer: string | undefined;
const fullKey = async () => (writer ??= await key(ALL_SCOPES));

async function call(path: string, options: { method?: string; body?: unknown; apiKey?: string } = {}) {
  const response = await fetch(`${API_URL}/api/v1${path}`, {
    method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
    headers: { authorization: `Bearer ${options.apiKey ?? await fullKey()}`, 'content-type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return { status: response.status, json: await response.json().catch(() => ({})) as Record<string, any> };
}
const post = (path: string, apiKey?: string) => call(path, { method: 'POST', apiKey });

const run = () => randomUUID().slice(0, 8);
async function openBatch(source: string): Promise<string> {
  const opened = await call('/imports', { body: { source_system: source, label: 'W421 test' } });
  expect(opened.status).toBe(201);
  cleanup.batches.push(opened.json.data.id);
  return opened.json.data.id;
}
async function product(slug: string): Promise<string> {
  const inserted = await db.from('products').insert({ name: `W421 ${slug}`, slug, price: 199, currency: 'PLN', is_active: false }).select('id').single();
  if (inserted.error) throw inserted.error;
  cleanup.products.push(inserted.data.id);
  return inserted.data.id;
}
const email = (tag: string, id: string) => { const address = `w421-${tag}-${id}@example.com`; cleanup.emails.push(address); return address; };
const order = (ref: string, address: string, productId: string, extra: Record<string, unknown> = {}) => ({
  kind: 'order', ref, email: address, placed_at: '2026-03-12T10:15:00Z', currency: 'PLN', total: 19900, status: 'paid',
  lines: [{ product: productId, unit_price: 19900 }], ...extra,
});
async function account(address: string) {
  const id = (await db.rpc('find_user_id_by_email', { p_email: address })).data as string | null;
  return id ? (await db.auth.admin.getUserById(id)).data.user : null;
}
async function importItems(batch: string, items: unknown[]) {
  const answer = await call(`/imports/${batch}/items`, { body: { items } });
  expect(answer.status).toBe(200);
  return answer.json.data;
}
const completedEvents = async (batch: string) =>
  (await db.from('business_events').select('id, deduplication_key').eq('event_type', 'import.completed').eq('payload->import->>id', batch)).data ?? [];

afterAll(async () => {
  const orders = [...cleanup.orders, ...((await db.from('payment_transactions').select('id').in('import_batch_id', cleanup.batches)).data?.map(row => row.id) ?? [])];
  await db.from('transfer_refunds').delete().in('transaction_id', orders);
  await db.from('invoices').delete().in('transaction_id', orders);
  await db.from('guest_purchases').delete().in('product_id', cleanup.products);
  await db.from('payment_line_items').delete().in('transaction_id', orders);
  await db.from('user_product_access').delete().in('product_id', cleanup.products);
  await db.from('payment_transactions').delete().in('id', orders);
  await db.from('import_items').delete().in('batch_id', cleanup.batches);
  await db.from('business_events').delete().eq('event_type', 'import.completed').in('payload->import->>id', cleanup.batches);
  await db.from('import_batches').delete().in('id', cleanup.batches);
  for (const address of cleanup.emails) {
    const user = await account(address);
    if (user) await db.auth.admin.deleteUser(user.id);
  }
  await db.from('products').delete().in('id', cleanup.products);
  await db.from('api_keys').delete().in('id', cleanup.keys);
});

describe('completing an import batch', () => {
  it('completes once: one import.completed per batch, a repeat answers 200 without a second event', async () => {
    const id = run(), source = `w421c${id}`;
    const batch = await openBatch(source);
    const course = await product(`w421-complete-${id}`);
    const address = email('complete', id);
    await importItems(batch, [{ kind: 'customer', ref: 'c-1', email: address }, order('o-1', address, course)]);

    const done = await post(`/imports/${batch}/complete`);
    expect(done.status).toBe(200);
    expect(done.json.data).toMatchObject({ id: batch, status: 'completed', completed_at: expect.any(String),
      summary: { totals: [{ currency: 'PLN', orders: 1, amount: 19900, refunded: 0 }] } });
    expect(await completedEvents(batch)).toEqual([{ id: expect.any(String), deduplication_key: `import.completed:${batch}` }]);

    const repeat = await post(`/imports/${batch}/complete`);
    expect(repeat.status).toBe(200);
    expect(repeat.json.data.status).toBe('completed');
    expect(await completedEvents(batch)).toHaveLength(1);
    expect((await call(`/imports/${batch}/items`, { body: { items: [order('o-2', address, course)] } })).status).toBe(409);
  });

  it('needs imports:write and an existing batch', async () => {
    const batch = await openBatch(`w421s${run()}`);
    const reader = await key(['imports:read']);
    expect((await post(`/imports/${batch}/complete`, reader)).status).toBe(403);
    expect((await post(`/imports/${batch}/revert`, reader)).status).toBe(403);
    expect((await post(`/imports/${randomUUID()}/complete`)).status).toBe(404);
    expect((await post(`/imports/${randomUUID()}/revert`)).status).toBe(404);
    expect((await post('/imports/not-a-uuid/complete')).status).toBe(400);
  });
});

describe('reverting an import batch', () => {
  it('removes everything the batch wrote and the accounts it created, then refuses to complete it', async () => {
    const id = run(), source = `w421r${id}`;
    const batch = await openBatch(source);
    const course = await product(`w421-revert-${id}`);
    const anna = email('anna', id), jan = email('jan', id);
    await importItems(batch, [
      { kind: 'customer', ref: 'c-1', email: anna, name: 'Anna Nowak' },
      order('o-1', anna, course, {
        invoice: { provider: 'fakturownia', provider_domain: 'w421.fakturownia.pl', number: 'FV 1/2026', view_url: 'https://w421.fakturownia.pl/invoice/1' },
        attribution: { consent: 'analytics', last: { source: 'newsletter', medium: 'email' } },
        access: [{ product: course }],
      }),
      { kind: 'access', ref: 'a-1', email: jan, product: course, granted_at: '2025-01-01T00:00:00Z' },
    ]);
    expect((await post(`/imports/${batch}/complete`)).status).toBe(200);
    const orderIds = (await db.from('payment_transactions').select('id').eq('import_batch_id', batch)).data!.map(row => row.id);
    expect(orderIds).toHaveLength(1);
    const before = await call(`/imports/${batch}`);
    expect(before.json.data.revert_blockers).toEqual([]);

    const reverted = await post(`/imports/${batch}/revert`);
    expect(reverted.status).toBe(200);
    expect(reverted.json.data).toMatchObject({ id: batch, status: 'reverted', reverted_at: expect.any(String), already_reverted: false,
      removed: { orders: 1, access: 2, invoices: 1, items: 3 } });
    expect(reverted.json.data.accounts.deleted.map((a: any) => a.email).sort()).toEqual([anna, jan].sort());
    expect(reverted.json.data.accounts).toMatchObject({ retained: [], failed: [] });
    expect(await account(anna)).toBeNull();
    expect(await account(jan)).toBeNull();
    for (const table of ['payment_line_items', 'invoices', 'purchase_attribution'] as const) {
      expect((await db.from(table).select('transaction_id').in('transaction_id', orderIds)).data).toEqual([]);
    }
    expect((await db.from('payment_transactions').select('id').in('id', orderIds)).data).toEqual([]);
    expect((await db.from('user_product_access').select('id').eq('product_id', course)).data).toEqual([]);
    expect((await db.from('import_items').select('id').eq('batch_id', batch)).data).toEqual([]);
    expect(await completedEvents(batch)).toHaveLength(1);

    // The report of a reverted batch is the one it had when reverted (its rows are gone), with what the revert removed.
    const after = await call(`/imports/${batch}`);
    expect(after.status).toBe(200);
    const { counts, unidentified, totals, placed_from, placed_to } = before.json.data;
    expect(totals).toEqual([{ currency: 'PLN', orders: 1, amount: 19900, refunded: 0 }]);
    expect(after.json.data).toMatchObject({ status: 'reverted', counts, unidentified, totals, placed_from, placed_to,
      removed: { orders: 1, access: 2, invoices: 1, items: 3 }, revert_blockers: [] });

    const closed = await post(`/imports/${batch}/complete`);
    expect(closed.status).toBe(409);
    expect(closed.json.error.details).toEqual({ reason: ['batch_reverted'] });

    // A repeat only retries deleting accounts: here one the batch marked after the revert (e.g. an interrupted request).
    const late = email('late', id);
    expect((await db.auth.admin.createUser({ email: late, email_confirm: true, app_metadata: { sellf_import: { batch, source, ref: 'c-late' } } })).error).toBeNull();
    const again = await post(`/imports/${batch}/revert`);
    expect(again.status).toBe(200);
    expect(again.json.data).toMatchObject({ status: 'reverted', already_reverted: true, removed: null });
    expect(again.json.data.accounts.deleted.map((a: any) => a.email)).toEqual([late]);
    expect(await account(late)).toBeNull();
  });

  it('refuses with the blockers GET shows, and changes nothing', async () => {
    const id = run(), source = `w421b${id}`;
    const batch = await openBatch(source);
    const course = await product(`w421-blocked-${id}`);
    const anna = email('blocked', id);
    const imported = await importItems(batch, [order('4512', anna, course)]);
    const orderId = imported.results[0].target_id as string;
    expect((await db.from('transfer_refunds').insert({ transaction_id: orderId, amount: 900, currency: 'PLN', request_tag: `w421-${id}`, status_after: 'partially_refunded', total_refunded_after: 900 })).error).toBeNull();

    const report = await call(`/imports/${batch}`);
    expect(report.json.data.revert_blockers).toEqual([{ kind: 'order_refunded', id: orderId, order_number: imported.results[0].order_number, source_ref: '4512' }]);
    const refused = await post(`/imports/${batch}/revert`);
    expect(refused.status).toBe(409);
    expect(refused.json.error.code).toBe('CONFLICT');
    expect(refused.json.error.details).toEqual({ reason: ['batch_has_blockers'], blockers: report.json.data.revert_blockers });
    expect((await call(`/imports/${batch}`)).json.data.status).toBe('open');
    expect((await db.from('payment_transactions').select('id').eq('id', orderId)).data).toHaveLength(1);
    expect(await account(anna)).not.toBeNull();
  });

  it('keeps an account whose creation claimed an earlier guest purchase in Sellf, and still reverts', async () => {
    const id = run(), source = `w421g${id}`;
    const batch = await openBatch(source);
    const course = await product(`w421-guest-course-${id}`);
    const earlier = await product(`w421-guest-earlier-${id}`);
    const guest = email('guest', id);
    const session = `cs_test_${randomUUID().replaceAll('-', '')}`;
    const tx = await db.from('payment_transactions').insert({ product_id: earlier, customer_email: guest, session_id: session, status: 'completed', amount: 4900, currency: 'PLN' }).select('id').single();
    expect(tx.error).toBeNull();
    cleanup.orders.push(tx.data!.id);
    expect((await db.from('guest_purchases').insert({ product_id: earlier, customer_email: guest, transaction_id: tx.data!.id, transaction_amount: 4900 })).error).toBeNull();

    await importItems(batch, [{ kind: 'customer', ref: 'c-1', email: guest }, order('o-1', guest, course, { access: [{ product: course }] })]);
    const created = await account(guest);
    expect((await db.from('user_product_access').select('product_id').eq('user_id', created!.id).order('product_id')).data!.map(row => row.product_id).sort())
      .toEqual([course, earlier].sort());

    const reverted = await post(`/imports/${batch}/revert`);
    expect(reverted.status).toBe(200);
    expect(reverted.json.data.accounts).toEqual({ deleted: [], failed: [], retained: [{ id: created!.id, email: guest, reason: 'has_data_outside_import' }] });
    expect(await account(guest)).not.toBeNull();
    expect((await db.from('user_product_access').select('product_id').eq('user_id', created!.id)).data).toEqual([{ product_id: earlier }]);
  });
});
