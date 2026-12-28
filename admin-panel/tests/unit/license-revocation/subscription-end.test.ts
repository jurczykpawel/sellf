/**
 * An ended subscription stays on the revocation list after its product is deleted.
 * REQUIRES: Supabase running locally.
 */
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { issueLicense } from '@/lib/license-keys/issue';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const sql = (statement: string) => execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
  { input: statement, encoding: 'utf8' }).trim();
const products: string[] = [], subscriptions: string[] = [];
let admin = '';

beforeAll(async () => {
  const created = await db.auth.admin.createUser({ email: `p8a-subend-${randomUUID()}@example.com`, email_confirm: true });
  if (created.error) throw created.error;
  admin = created.data.user.id;
  sql(`INSERT INTO public.admin_users(user_id) VALUES('${admin}') ON CONFLICT DO NOTHING;`);
  await storeSellerKey(db, { sellerId: admin, ...generateSellerKeypair(), custody: 'managed' });
});
afterAll(async () => {
  const list = (ids: string[]) => ids.map(id => `'${id}'`).join(',');
  sql(`DELETE FROM public.issued_licenses WHERE original_seller_id='${admin}';
    DELETE FROM public.payment_transactions WHERE subscription_id IN (${list(subscriptions)});
    DELETE FROM public.subscriptions WHERE id IN (${list(subscriptions)});
    DELETE FROM public.products WHERE id IN (${list(products)});
    DELETE FROM public.seller_license_keys WHERE original_seller_id='${admin}';`);
  await db.auth.admin.deleteUser(admin);
});

/** A subscription order whose paid period is over, with the license it issued. */
async function ordered(status: 'active' | 'canceled') {
  const product = randomUUID(), subscription = randomUUID(), key = subscription.replaceAll('-', '');
  const order = `in_${key}`, email = `p8a-sub-${key}@example.com`;
  products.push(product); subscriptions.push(subscription);
  sql(`INSERT INTO public.products(id,name,slug,price,currency,seller_id,issue_license_on_purchase)
      VALUES('${product}','Plan','p8a-${product}',10,'PLN','${admin}',true);
    INSERT INTO public.subscriptions(id,product_id,stripe_customer_id,stripe_subscription_id,status)
      VALUES('${subscription}','${product}','cus_${key}','sub_${key}','${status}');
    INSERT INTO public.payment_transactions(session_id,product_id,customer_email,amount,currency,subscription_id,stripe_invoice_id)
      VALUES('${order}','${product}','${email}',10,'PLN','${subscription}','${order}');`);
  expect(await issueLicense(db, { productId: product, email, orderId: order })).toBeTruthy();
  sql(`UPDATE public.issued_licenses SET expires_at=now()-interval '1 day' WHERE order_id='${order}';`);
  return { product, order };
}
const listed = (order: string) => {
  const hash = createHash('sha256').update(order).digest('hex');
  return sql(`SELECT count(*) FROM public.seller_revoked_orders('${admin}','${hash}');`) === '1';
};

describe('an ended subscription on the revocation list', () => {
  it('stays listed after its archived product is deleted permanently', async () => {
    const { product, order } = await ordered('canceled');
    expect(listed(order)).toBe(true);
    for (const permanent of [false, true]) {
      const removed = await db.rpc('remove_product_as', { event_actor: { type: 'user', id: admin },
        p_product_id: product, actor_id: admin, p_permanent: permanent });
      expect(removed.error).toBeNull();
    }
    expect(sql(`SELECT count(*) FROM public.products WHERE id='${product}';`)).toBe('0');
    expect(listed(order)).toBe(true);
  });

  it('is not listed while the subscription goes on', async () => {
    const { order } = await ordered('active');
    expect(listed(order)).toBe(false);
  });
});
