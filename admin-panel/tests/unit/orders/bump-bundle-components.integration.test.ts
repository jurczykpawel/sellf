/**
 * A bundle bought as an order bump grants its components to every buyer of the order, signed in or a guest
 * claiming later, as the bundle was composed when the order completed; the order records them, so a full
 * refund takes them back and a restore after a failed refund gives back the same term as the purchase.
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (W391f: snapshot_order_bundle_components, grant_product_and_bundle_components)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, expect, it } from 'vitest';
import { revokeTransactionAccess } from '@/lib/services/access-revocation';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const txs: string[] = []; const users: string[] = []; const products: string[] = []; const offers: string[] = [];
async function checked<T>(r: { data: T; error: unknown }): Promise<NonNullable<T>> {
  if (r.error) throw r.error; return r.data!;
}
afterEach(async () => {
  await db.from('guest_purchases').delete().in('transaction_id', txs);
  await db.from('payment_refunds').delete().in('transaction_id', txs);
  await db.from('payment_transactions').delete().in('id', txs.splice(0));
  for (const id of users.splice(0)) await db.auth.admin.deleteUser(id);
  await db.from('order_bumps').delete().in('id', offers.splice(0));
  await db.from('bundle_items').delete().in('bundle_product_id', products);
});
afterAll(async () => {
  await db.from('business_events').delete().in('product_id', products);
  await db.from('products').delete().in('id', products);
});

async function product(fields: Record<string, unknown> = {}) {
  const slug = `bump-bundle-${crypto.randomUUID()}`;
  const id = (await checked(await db.from('products').insert({ name: slug, slug, price: 100, currency: 'PLN', is_active: true, price_includes_vat: true, ...fields }).select('id').single())).id as string;
  products.push(id); return id;
}
async function compose(bundle: string, ...components: string[]) {
  for (const component of components) await checked(await db.from('bundle_items').insert({ bundle_product_id: bundle, component_product_id: component }));
}
/** A main product with a bundle offered as its order bump. */
async function shop(options: { mainBundle?: boolean; componentDays?: number } = {}) {
  const main = await product(options.mainBundle ? { is_bundle: true } : {});
  const bundle = await product({ is_bundle: true });
  const c1 = await product(options.componentDays ? { auto_grant_duration_days: options.componentDays } : {});
  const c2 = await product();
  offers.push((await checked(await db.from('order_bumps').insert({ main_product_id: main, bump_product_id: bundle, bump_title: 'Bundle add-on' }).select('id').single())).id);
  return { main, bundle, c1, c2, offer: offers.at(-1)! };
}
const line = (main: string, extra: Record<string, unknown> = {}) => ({ product_id: main, item_type: 'main_product', quantity: 1, unit_price: 100, total_price: 100, discounted_total: 100, currency: 'PLN', product_name: 'Main', tax_behavior: 'inclusive', vat_rate: 0, ...extra });
async function place(s: Awaited<ReturnType<typeof shop>>, email: string, userId: string | null, provider: 'stripe' | 'bank_transfer') {
  const placed = await checked(await db.rpc('place_order', {
    p_order: { payment_provider: provider, product_id: s.main, customer_email: email, currency: 'PLN', ...(provider === 'stripe' ? { session_id: `cs_${crypto.randomUUID().replaceAll('-', '')}` } : {}), ...(userId ? { user_id: userId } : {}) },
    p_lines: [line(s.main), line(s.main, { product_id: s.bundle, item_type: 'order_bump', order_bump_id: s.offer, unit_price: 20, total_price: 20, discounted_total: 20, product_name: 'Bundle add-on' })],
  }));
  txs.push(placed.transaction_id);
  return checked(await db.from('payment_transactions').select('*').eq('id', placed.transaction_id).single()) as Promise<{ id: string; session_id: string | null; amount: number }>;
}
async function paid(s: Awaited<ReturnType<typeof shop>>, email: string, userId: string | null, provider: 'stripe' | 'bank_transfer' = 'stripe') {
  const tx = await place(s, email, userId, provider);
  const done = provider === 'stripe'
    ? await db.rpc('process_stripe_payment_completion_with_bump', { session_id_param: tx.session_id, product_id_param: s.main, customer_email_param: email,
      amount_total: tx.amount, currency_param: 'PLN', ...(userId ? { user_id_param: userId } : {}), bump_product_ids_param: [s.bundle] })
    : await db.rpc('complete_offline_order', { p_transaction_id: tx.id, p_paid_minor: tx.amount });
  expect(done.error).toBeNull(); expect(done.data).toMatchObject({ success: true });
  return tx;
}
async function buyer(email: string) {
  const r = await checked(await db.auth.admin.createUser({ email, email_confirm: true })); users.push(r.user.id); return r.user.id;
}
const address = () => `bump-bundle-${crypto.randomUUID()}@example.com`;
const owned = async (userId: string) => (await checked(await db.from('user_product_access').select('product_id').eq('user_id', userId))).map(r => r.product_id).sort();
const expiry = async (userId: string, productId: string) => (await checked(await db.from('user_product_access').select('access_expires_at').eq('user_id', userId).eq('product_id', productId).single())).access_expires_at as string | null;

it.each([
  ['a signed-in buyer', true],
  ['a guest who registers later', false],
])('grants the components of a bundle bought as an order bump to %s and a full refund takes them back @J731', async (_case, signedIn) => {
  const s = await shop(); await compose(s.bundle, s.c1);
  const email = address();
  const early = signedIn ? await buyer(email) : null;
  const tx = await paid(s, email, early);
  const userId = early ?? await buyer(email);
  expect(await owned(userId)).toEqual([s.main, s.bundle, s.c1].sort());
  expect(await checked(await db.from('order_bundle_components').select('bundle_product_id,component_product_id').eq('transaction_id', tx.id)))
    .toEqual([{ bundle_product_id: s.bundle, component_product_id: s.c1 }]);

  await checked(await db.from('payment_transactions').update({ status: 'refunded', refunded_amount: tx.amount }).eq('id', tx.id));
  expect((await revokeTransactionAccess(db, { transactionId: tx.id, userId, productId: s.main, sessionId: tx.session_id })).warnings).toEqual([]);
  expect(await owned(userId)).toEqual([]);
});

it.each([
  ['paid by card', 'stripe'],
  ['paid by bank transfer', 'bank_transfer'],
] as const)('a guest order %s keeps the bump bundle as it was at payment when the guest registers later @J731', async (_case, provider) => {
  const s = await shop(); await compose(s.bundle, s.c1);
  const email = address();
  await paid(s, email, null, provider);
  await compose(s.bundle, s.c2);
  const userId = await buyer(email);
  expect(await owned(userId)).toEqual([s.main, s.bundle, s.c1].sort());
});

it('a bump bundle without components at payment grants none added later @J731', async () => {
  const s = await shop();
  const email = address();
  await paid(s, email, null);
  await compose(s.bundle, s.c2);
  const userId = await buyer(email);
  expect(await owned(userId)).toEqual([s.main, s.bundle].sort());
});

it('a component in both the main bundle and the bump bundle gets the same term after a failed refund as after the purchase @J34', async () => {
  const s = await shop({ mainBundle: true, componentDays: 10 });
  await compose(s.main, s.c1); await compose(s.bundle, s.c1);
  const email = address();
  const userId = await buyer(email);
  const tx = await paid(s, email, userId);
  const purchased = await expiry(userId, s.c1);
  expect(Date.parse(purchased!)).toBeLessThan(Date.now() + 11 * 86400_000);

  const refund = `re_${crypto.randomUUID().replaceAll('-', '')}`;
  await checked(await db.from('payment_transactions').update({ status: 'refunded', refunded_amount: tx.amount, refund_id: refund, refund_status: 'succeeded' }).eq('id', tx.id));
  expect((await db.rpc('observe_payment_refund', { p_transaction_id: tx.id, p_refund_id: refund, p_amount: tx.amount, p_currency: 'PLN', p_status: 'succeeded' })).error).toBeNull();
  expect((await revokeTransactionAccess(db, { transactionId: tx.id, userId, productId: s.main, sessionId: tx.session_id })).warnings).toEqual([]);
  expect(await owned(userId)).toEqual([]);
  expect((await db.rpc('observe_payment_refund', { p_transaction_id: tx.id, p_refund_id: refund, p_amount: tx.amount, p_currency: 'PLN', p_status: 'failed' })).error).toBeNull();
  await checked(await db.from('payment_transactions').update({ status: 'completed', refunded_amount: 0, refund_status: 'failed' }).eq('id', tx.id));
  expect(await checked(await db.rpc('restore_order_after_failed_refund', { p_transaction_id: tx.id }))).toMatchObject({ restored: true });

  expect(await owned(userId)).toEqual([s.main, s.bundle, s.c1].sort());
  expect(Math.abs(Date.parse((await expiry(userId, s.c1))!) - Date.parse(purchased!))).toBeLessThan(60_000);
});

/** The upgrade backfill of the release migration, exactly as shipped. */
function backfill(): string {
  const migration = readFileSync(new URL('../../../../supabase/migrations/20261212190000_release_2026_12_1.sql', import.meta.url), 'utf8');
  const start = migration.indexOf('-- Orders completed before this release');
  const end = migration.indexOf('bundle_components_recorded_at IS NULL;', start) + 'bundle_components_recorded_at IS NULL;'.length;
  expect(start).toBeGreaterThan(0);
  return migration.slice(start, end);
}

it('the upgrade records the add-on bundle of a cancelled 12.0 order, so reopening the transfer grants its components @J731', async () => {
  const s = await shop({ mainBundle: true }); await compose(s.bundle, s.c1);
  const email = address();
  const userId = await buyer(email);
  const tx = await place(s, email, userId, 'bank_transfer');
  // As 2026.12.0 left it: the main bundle recorded, the add-on bundle not, the transfer cancelled.
  await checked(await db.from('payment_transactions').update({ status: 'cancelled', cancel_reason: 'admin', bundle_components_recorded_at: new Date().toISOString() }).eq('id', tx.id));
  await checked(await db.from('order_bundle_components').delete().eq('transaction_id', tx.id));
  const block = backfill();
  // Twice in one transaction: a repeated run must not fail on its own temporary table.
  execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: `BEGIN;\n${block}\n${block}\nCOMMIT;`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

  expect((await db.rpc('_reopen_cancelled_transfer', { p_id: tx.id })).error).toBeNull();
  const done = await db.rpc('complete_offline_order', { p_transaction_id: tx.id, p_paid_minor: tx.amount });
  expect(done.error).toBeNull(); expect(done.data).toMatchObject({ success: true });
  expect(await owned(userId)).toEqual([s.main, s.bundle, s.c1].sort());
});
