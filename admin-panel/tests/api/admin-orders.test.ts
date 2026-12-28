/**
 * API integration: GET /api/admin/orders — the Payments page "Orders" list a seller sees.
 * Seeds one paid order, one bank transfer, one free claim, one manual grant and one lead
 * for a unique email, then reads the list through a real admin session.
 * Run: bun run test:api (requires dev server + supabase running)
 * @see src/app/api/admin/orders/route.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { createHash, randomBytes, randomUUID } from 'crypto';

const API_URL = process.env.TEST_API_URL || 'http://localhost:3777';
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || '');

async function sessionCookie(email: string, password: string): Promise<string> {
  const { data } = await createClient(SUPABASE_URL, ANON_KEY).auth.signInWithPassword({ email, password });
  if (!data.session) throw new Error(`Login failed for ${email}`);
  return `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(data.session)).toString('base64url')}`;
}

interface OrderRow { id: string; type: string; status: string; orderNumber: number | null; email: string | null; source?: unknown }

describe('GET /api/admin/orders', () => {
  const r = randomBytes(4).toString('hex');
  const tag = `orders-${r}`;
  const created = { products: [] as string[], users: [] as string[], tx: [] as string[], leads: [] as string[], batches: [] as string[] };
  let adminCookie = '';
  let paidOrderNumber = 0;
  /** The imported order's number in the previous shop: digits, like a WooCommerce order number. */
  const importRef = String(4_000_000_000 + Math.floor(Math.random() * 1_000_000_000));
  /** Grant times of the imported access rows: a past second of this run only, so the unfiltered list can be read from just after them. */
  const importGrantedAt = new Date(Date.UTC(2001, 0, 1) + Math.floor(Math.random() * 300_000_000) * 1000);
  const importGranted = (secondsBefore: number) => new Date(importGrantedAt.getTime() - secondsBefore * 1000).toISOString();

  const list = async (query: string, cookie = adminCookie) => {
    const response = await fetch(`${API_URL}/api/admin/orders?${query}`, { headers: { Cookie: cookie } });
    return { status: response.status, body: await response.json().catch(() => ({})) as { orders?: OrderRow[] } };
  };

  beforeAll(async () => {
    const adminId = process.env.TEST_AUTH_USER_ID!;
    const adminEmail = (await supabase.auth.admin.getUserById(adminId)).data.user!.email!;
    adminCookie = await sessionCookie(adminEmail, 'TestPassword123!');

    const product = async (price: number) => {
      const { data, error } = await supabase.from('products')
        .insert({ name: `Orders ${price} ${r}`, slug: `orders-${price}-${r}`, description: 'orders list test', price, currency: 'PLN', is_active: true })
        .select('id').single();
      if (error) throw error;
      created.products.push(data.id);
      return data.id as string;
    };
    const paidId = await product(49);
    const freeId = await product(0);
    const user = async (label: string) => {
      const { data, error } = await supabase.auth.admin.createUser({ email: `${tag}-${label}@example.com`, password: 'password123', email_confirm: true });
      if (error) throw error;
      created.users.push(data.user!.id);
      return data.user!.id;
    };
    const buyerId = await user('buyer');
    const freeUserId = await user('free');
    const manualUserId = await user('manual');

    const { data: paid, error: paidError } = await supabase.from('payment_transactions').insert({
      customer_email: `${tag}-buyer@example.com`, user_id: buyerId, amount: 4900, currency: 'PLN', status: 'completed',
      product_id: paidId, session_id: `cs_orders_${r}`, stripe_payment_intent_id: `pi_orders_${r}`,
    }).select('id, order_number').single();
    if (paidError) throw paidError;
    created.tx.push(paid.id);
    paidOrderNumber = paid.order_number;
    const { data: transfer, error: transferError } = await supabase.from('payment_transactions').insert({
      customer_email: `${tag}-transfer@example.com`, amount: 4900, currency: 'PLN', status: 'awaiting_payment',
      product_id: paidId, payment_provider: 'bank_transfer', pricing_snapshot_version: 1,
      payment_due_at: '2099-01-01T00:00:00Z', metadata: { customer_email: `${tag}-transfer@example.com` },
    }).select('id').single();
    if (transferError) throw transferError;
    created.tx.push(transfer.id);
    // An order moved from a previous shop: paid outside Sellf, listed as an import, never as a sale.
    const batchId = randomUUID();
    const { error: batchError } = await supabase.from('import_batches').insert({ id: batchId, source_system: 'orderstest', created_by: adminId });
    if (batchError) throw batchError;
    created.batches.push(batchId);
    const { data: imported, error: importError } = await supabase.from('payment_transactions').insert({
      customer_email: `${tag}-imported@example.com`, amount: 4900, currency: 'PLN', status: 'completed', product_id: paidId,
      payment_provider: 'import', pricing_snapshot_version: 1, paid_at: '2026-03-12T10:16:40Z', fulfillment_pending: false,
      source_system: 'orderstest', source_ref: importRef, source_gateway: 'przelewy24', import_batch_id: batchId,
    }).select('id').single();
    if (importError) throw importError;
    created.tx.push(imported.id);

    // Sources as recorded by the granting paths (see supabase/tests/grant-source.sql). The coupon
    // user claimed a PAID product for free: the list must say "free", not guess "manual" by price.
    const couponUserId = await user('coupon');
    // Imported access: the order's own access is explained by the imported order (never a second row);
    // access the previous shop granted without an order is listed by itself under imports.
    const importedUserId = await user('imported');
    const importAccessUserId = await user('importaccess');
    const { data: importedAccess, error: importAccessError } = await supabase.from('user_product_access').insert([
      { user_id: importedUserId, product_id: paidId, grant_source: 'import', access_granted_at: importGranted(0), independent_access: null },
      { user_id: importAccessUserId, product_id: paidId, grant_source: 'import', access_granted_at: importGranted(1),
        independent_access: { kind: 'add', version: 0, grantedAt: importGranted(1), expiresAt: null } },
    ]).select('id, user_id');
    if (importAccessError) throw importAccessError;
    // An import records every row it creates (import_history_item); the list tells an order's access from access without an order by it.
    const accessOf = (userId: string) => importedAccess.find(a => a.user_id === userId)!.id;
    const { error: itemsError } = await supabase.from('import_items').insert([
      { batch_id: batchId, source_system: 'orderstest', kind: 'order', source_ref: importRef, outcome: 'created', target_id: imported.id,
        target_state: { status: 'completed', refunded_amount: 0, access: [accessOf(importedUserId)] } },
      { batch_id: batchId, source_system: 'orderstest', kind: 'access', source_ref: `access-${r}`, outcome: 'created', target_id: accessOf(importAccessUserId), target_state: null },
    ]);
    if (itemsError) throw itemsError;
    const { error: accessError } = await supabase.from('user_product_access').insert([
      { user_id: buyerId, product_id: paidId, grant_source: 'purchase' },
      { user_id: freeUserId, product_id: freeId, grant_source: 'free' },
      { user_id: manualUserId, product_id: paidId, grant_source: 'manual' },
      { user_id: couponUserId, product_id: paidId, grant_source: 'free' },
    ]);
    if (accessError) throw accessError;

    const { data: lead, error: leadError } = await supabase.from('lead_submissions').insert({
      token_hash: createHash('sha256').update(tag).digest('hex'), email: `${tag}-lead@example.com`, product_id: freeId,
      source: 'https://example.com/landing', expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    }).select('id').single();
    if (leadError) throw leadError;
    created.leads.push(lead.id);
  });

  afterAll(async () => {
    await supabase.from('lead_submissions').delete().in('id', created.leads);
    await supabase.from('user_product_access').delete().in('user_id', created.users);
    await supabase.from('payment_transactions').delete().in('id', created.tx);
    await supabase.from('import_items').delete().in('batch_id', created.batches);
    await supabase.from('import_batches').delete().in('id', created.batches);
    await supabase.from('products').delete().in('id', created.products);
    for (const id of created.users) await supabase.auth.admin.deleteUser(id);
  });

  it('lists paid, transfer, free, manual and lead entries for the seller @J190', async () => {
    const { status, body } = await list(`search=${encodeURIComponent(tag)}`);
    expect(status).toBe(200);
    const summary = body.orders!.map(o => [o.email, o.type, o.status]).sort();
    expect(summary).toEqual([
      [`${tag}-buyer@example.com`, 'paid', 'completed'],
      [`${tag}-coupon@example.com`, 'free', 'active'],
      [`${tag}-free@example.com`, 'free', 'active'],
      [`${tag}-imported@example.com`, 'import', 'completed'],
      [`${tag}-importaccess@example.com`, 'import', 'active'],
      [`${tag}-lead@example.com`, 'lead', 'pending'],
      [`${tag}-manual@example.com`, 'manual', 'active'],
      [`${tag}-transfer@example.com`, 'transfer', 'awaiting_payment'],
    ].sort());
  });

  it('filters by type and finds an order by number @J190', async () => {
    const leads = await list(`type=lead&search=${encodeURIComponent(tag)}`);
    expect(leads.body.orders!.map(o => o.type)).toEqual(['lead']);
    const byNumber = await list(`search=${paidOrderNumber}`);
    expect(byNumber.body.orders!.map(o => o.orderNumber)).toEqual([paidOrderNumber]);
  });

  it('pages through the same list with a cursor, without gaps or repeats @J190', async () => {
    const seen: string[] = [];
    let cursor: string | null = '';
    for (let i = 0; i < 10 && cursor !== null; i++) {
      const { status, body } = await list(`limit=2&search=${encodeURIComponent(tag)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(status).toBe(200);
      const page = body as { orders: OrderRow[]; nextCursor: string | null };
      expect(page.orders.length).toBeLessThanOrEqual(2);
      seen.push(...page.orders.map(o => o.id));
      cursor = page.nextCursor;
    }
    const { body: whole } = await list(`search=${encodeURIComponent(tag)}`);
    expect(seen).toEqual(whole.orders!.map(o => o.id));
    expect(seen).toHaveLength(8);
  });

  it('keeps an imported order out of the paid sales and lists it under imports', async () => {
    const paid = await list(`type=paid&search=${encodeURIComponent(tag)}`);
    expect(paid.body.orders!.map(o => [o.email, o.type])).toEqual([[`${tag}-buyer@example.com`, 'paid']]);
    const imports = await list(`type=import&search=${encodeURIComponent(tag)}`);
    expect(imports.body.orders!.map(o => [o.email, o.type, o.orderNumber === null])).toEqual([
      [`${tag}-imported@example.com`, 'import', false],
      [`${tag}-importaccess@example.com`, 'import', true],
    ]);
  });

  it('lists access imported without an order once, and the access of an imported order only as that order', async () => {
    for (const query of [`type=import&search=${encodeURIComponent(tag)}`, `search=${encodeURIComponent(tag)}`]) {
      const { status, body } = await list(query);
      expect(status, query).toBe(200);
      const ours = body.orders!.filter(o => o.email?.startsWith(`${tag}-import`));
      expect(ours.map(o => [o.email, o.id.split(':')[0]]), query).toEqual([
        [`${tag}-imported@example.com`, 'tx'],
        [`${tag}-importaccess@example.com`, 'access'],
      ]);
    }
    // The status filter is a second row condition: both must hold.
    const active = await list(`type=import&status=active&search=${encodeURIComponent(tag)}`);
    expect(active.body.orders!.map(o => o.email)).toEqual([`${tag}-importaccess@example.com`]);
    const expired = await list(`type=import&status=expired&search=${encodeURIComponent(tag)}`);
    expect(expired.body.orders).toEqual([]);
    // Without a search the access rows are read from the table: from just after this run's grant times, only ours are that new.
    const after = Buffer.from(JSON.stringify({ createdAt: new Date(importGrantedAt.getTime() + 1000).toISOString(), id: 'access:0' })).toString('base64url');
    for (const type of ['import', 'all']) {
      const { status, body } = await list(`type=${type}&limit=2&cursor=${after}`);
      expect(status, type).toBe(200);
      expect(body.orders![0], type).toMatchObject({ email: `${tag}-importaccess@example.com`, type: 'import' });
      expect(body.orders!.filter(o => o.email === `${tag}-imported@example.com`), type).toEqual([]);
    }
    for (const email of [`${tag}-imported@example.com`, `${tag}-importaccess@example.com`]) {
      const { body } = await list(`search=${encodeURIComponent(email)}`);
      expect(body.orders!.map(o => [o.email, o.type]), email).toEqual([[email, 'import']]);
    }
  });

  it('finds an imported order by its number from the previous shop, typed with or without #, and names its origin', async () => {
    for (const phrase of [importRef, `#${importRef}`]) {
      for (const type of ['all', 'import']) {
        const { status, body } = await list(`type=${type}&search=${encodeURIComponent(phrase)}`);
        expect(status).toBe(200);
        expect(body.orders!.map(o => [o.email, o.type, o.source])).toEqual([
          [`${tag}-imported@example.com`, 'import', { system: 'orderstest', gateway: 'przelewy24', ref: importRef }],
        ]);
      }
    }
    const paid = await list(`type=paid&search=${encodeURIComponent(`#${importRef}`)}`);
    expect(paid.body.orders).toEqual([]);
    const { body } = await list(`search=${encodeURIComponent(tag)}`);
    expect(body.orders!.filter(o => o.type !== 'import').map(o => o.source ?? null)).toEqual(Array(6).fill(null));
  });

  it('filters by status on the server @J190', async () => {
    const { body } = await list(`status=awaiting_payment&search=${encodeURIComponent(tag)}`);
    expect(body.orders!.map(o => o.type)).toEqual(['transfer']);
  });

  it('finds orders by product name, as the search placeholder promises @J190', async () => {
    const { status, body } = await list(`search=${encodeURIComponent(`Orders 49 ${r}`)}`);
    expect(status).toBe(200);
    expect(body.orders!.map(o => [o.email, o.type]).sort()).toEqual([
      [`${tag}-buyer@example.com`, 'paid'],
      [`${tag}-coupon@example.com`, 'free'],
      [`${tag}-imported@example.com`, 'import'],
      [`${tag}-importaccess@example.com`, 'import'],
      [`${tag}-manual@example.com`, 'manual'],
      [`${tag}-transfer@example.com`, 'transfer'],
    ].sort());
  });

  it('answers hostile search phrases without an error or extra rows (W146 B4) @J190', async () => {
    for (const phrase of ["' OR 1=1 --", `${tag} OR 1=1 --`, '*', '%', 'a,b', '(a)', '"q"', 'x),id.neq.(0']) {
      const { status, body } = await list(`search=${encodeURIComponent(phrase)}&limit=100`);
      expect(status, phrase).toBe(200);
      expect(body.orders!.filter(o => o.email?.startsWith(tag)), phrase).toEqual([]);
    }
  });

  it('rejects anonymous callers and invalid filters @J190', async () => {
    expect((await list('', '')).status).toBe(401);
    expect((await list('type=everything')).status).toBe(400);
    expect((await list('cursor=garbage')).status).toBe(400);
  });
});
