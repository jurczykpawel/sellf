/**
 * The license in the order details is the license of that order.
 * REQUIRES: Supabase running locally.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, expect, it, vi } from 'vitest';
import { createAdminClient } from '@/lib/supabase/admin';
import { getPaymentDetailSections } from '@/lib/actions/payment-details';

vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: async (fn: (ctx: unknown) => unknown) =>
  fn({ dataClient: (await import('@/lib/supabase/admin')).createAdminClient() }) }));

const db = createAdminClient();
const product = randomUUID();
const ok = <T extends { error: unknown }>(result: T) => { if (result.error) throw new Error(JSON.stringify(result.error)); return result; };
afterAll(async () => {
  for (const table of ['issued_licenses', 'payment_transactions']) await db.from(table as never).delete().eq('product_id', product);
  await db.from('products').delete().eq('id', product);
});

async function order(email: string): Promise<{ id: string; pi: string }> {
  const id = randomUUID(), pi = `pi_${id.replaceAll('-', '')}`;
  ok(await db.from('payment_transactions').insert({ id, product_id: product, customer_email: email, session_id: pi,
    stripe_payment_intent_id: pi, amount: 1000, currency: 'PLN', status: 'completed' }));
  return { id, pi };
}
async function license(email: string, orderId: string, issuedAt: string): Promise<string> {
  const id = randomUUID();
  ok(await db.from('issued_licenses').insert({ id, product_id: product, email, order_id: orderId, original_seller_id: randomUUID(),
    kid: 'k', license_key: `test-${id}`, issued_at: issuedAt }));
  return id;
}
const shown = async (transactionId: string) => (await getPaymentDetailSections(transactionId)).data!.license.data!.licenseId;

it('shows the order license, then the one of exactly the same address, and no other', async () => {
  ok(await db.from('products').insert({ id: product, name: 'Licensed', slug: `lic-${product}`, price: 10, currency: 'PLN', issue_license_on_purchase: true }));
  const run = product.slice(0, 8);
  await license(`anna-${run}@example.com`, `pi_other_${run}`, '2026-01-01T00:00:00Z');
  const buyer = await order(`anna-b-${run}@example.com`);
  expect(await shown(buyer.id)).toBeNull();

  const own = await license(`anna-b-${run}@example.com`, buyer.pi, '2026-01-02T00:00:00Z');
  await license(`anna-b-${run}@example.com`, `pi_later_${run}`, '2026-03-01T00:00:00Z');
  expect(await shown(buyer.id)).toBe(own);

  const older = await order(`Old-${run}@Example.com`);
  const legacy = await license(`old-${run}@example.com`, `legacy_${run}`, '2026-01-03T00:00:00Z');
  expect(await shown(older.id)).toBe(legacy);
});
