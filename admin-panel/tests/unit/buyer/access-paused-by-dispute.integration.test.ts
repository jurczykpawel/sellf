/** Whether a buyer's ended access is in fact paused by an open payment dispute (not ended).
 * REQUIRES: Supabase running locally.
 * @see src/lib/payment/access-paused-by-dispute.ts
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAccessPausedByDispute } from '@/lib/payment/access-paused-by-dispute';

const db = createAdminClient();
let product: string, user: string, tx: string, dispute: string;

beforeEach(async () => {
  product = randomUUID(); tx = randomUUID(); dispute = `dp_paused_${tx}`;
  const created = await db.auth.admin.createUser({ email: `paused-${tx}@example.com`, email_confirm: true });
  expect(created.error).toBeNull(); user = created.data.user!.id;
  expect((await db.from('products').insert({ id: product, name: 'Paused course', slug: `paused-${product}`, price: 49, currency: 'PLN' })).error).toBeNull();
  expect((await db.from('payment_transactions').insert({ id: tx, product_id: product, user_id: user, customer_email: `paused-${tx}@example.com`,
    session_id: `pi_paused_${tx.replace(/-/g, "")}`, amount: 4900, currency: 'PLN', status: 'completed' })).error).toBeNull();
  expect((await db.from('user_product_access').insert({ user_id: user, product_id: product })).error).toBeNull();
});
afterEach(async () => {
  await db.from('payment_disputes').delete().eq('transaction_id', tx);
  await db.from('user_product_access').delete().eq('user_id', user);
  await db.from('payment_transactions').delete().eq('id', tx);
  await db.from('products').delete().eq('id', product);
  await db.auth.admin.deleteUser(user);
});

const access = async () => (await db.from('user_product_access').select('id, access_expires_at').eq('user_id', user).eq('product_id', product).single()).data!;
const applyDispute = async (status: string, closed: boolean) => {
  const { error } = await db.rpc('apply_payment_dispute', { p_transaction_id: tx, p_dispute_id: dispute, p_status: status, p_closed: closed,
    p_reason: 'fraudulent', p_amount: 4900, p_currency: 'pln', p_created: new Date().toISOString() });
  expect(error).toBeNull();
};

it('recognizes access an open dispute suspended', async () => {
  await applyDispute('needs_response', false);
  const row = await access();
  expect(row.access_expires_at).not.toBeNull();
  expect(await isAccessPausedByDispute(db, row)).toBe(true);
});

it('treats access a lost dispute ended as ended', async () => {
  await applyDispute('needs_response', false);
  await applyDispute('lost', true);
  expect(await isAccessPausedByDispute(db, await access())).toBe(false);
});

it('treats access that simply expired as ended', async () => {
  expect((await db.from('user_product_access').update({ access_granted_at: '2025-12-01T00:00:00Z', access_expires_at: '2026-01-01T00:00:00Z' }).eq('user_id', user)).error).toBeNull();
  expect(await isAccessPausedByDispute(db, await access())).toBe(false);
});

it('treats a later access that ended on its own date as ended while the old dispute is still open', async () => {
  await applyDispute('needs_response', false);
  // The buyer bought again after the suspension; that newer access then ran out on a different date.
  expect((await db.from('user_product_access').update({ access_granted_at: '2025-12-01T00:00:00Z', access_expires_at: '2026-01-01T00:00:00Z' })
    .eq('user_id', user)).error).toBeNull();
  const row = await access();
  expect((await db.from('payment_disputes').select('closed').eq('stripe_dispute_id', dispute).single()).data?.closed).toBe(false);
  expect(await isAccessPausedByDispute(db, row)).toBe(false);
});

it('recognizes access paused after a purchase made during the dispute was refunded @J34', async () => {
  await applyDispute('needs_response', false);
  const later = randomUUID();
  expect((await db.from('payment_transactions').insert({ id: later, product_id: product, user_id: user, customer_email: `paused-${tx}@example.com`,
    session_id: `pi_paused_${later.replace(/-/g, '')}`, amount: 4900, currency: 'PLN', status: 'completed' })).error).toBeNull();
  try {
    expect((await db.rpc('grant_product_and_bundle_components', { user_id_param: user, product_id_param: product, transaction_id_param: later })).error).toBeNull();
    const bought = await access();
    expect(await isAccessPausedByDispute(db, bought)).toBe(false);
    expect((await db.from('payment_transactions').update({ status: 'refunded', refunded_amount: 4900 }).eq('id', later)).error).toBeNull();
    expect((await db.rpc('revoke_order_product_access', { p_transaction_id: later, p_user_id: user, p_product_id: product })).error).toBeNull();
    const paused = await access();
    expect(new Date(paused.access_expires_at!).getTime()).toBeLessThanOrEqual(Date.now());
    expect(await isAccessPausedByDispute(db, paused)).toBe(true);
  } finally {
    await db.from('payment_transactions').delete().eq('id', later);
  }
});
