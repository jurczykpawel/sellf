/**
 * Fixtures of the database-rows tests: what a signed-in account may read and write through PostgREST itself.
 * Real roles, real database; every fixture has its own account and slug.
 * REQUIRES: Supabase running locally.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll } from 'vitest';
import { getTestDatabaseContainer } from '../../helpers/database-container';

export const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

export const sql = (statement: string): string => execFileSync('docker',
  ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
  { input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();

const products: string[] = [], users: string[] = [], coupons: string[] = [];
// Rows left behind would count in the shop-wide statistics other tests read.
afterAll(async () => {
  const list = (ids: string[]) => ids.map(id => `'${id}'`).join(',');
  if (coupons.length) sql(`DELETE FROM public.coupon_redemptions WHERE coupon_id IN (${list(coupons)}); DELETE FROM public.coupons WHERE id IN (${list(coupons)});`);
  if (products.length) {
    const ids = list(products);
    // Affiliate rules refuse deletes by design.
    sql(`BEGIN; SET LOCAL session_replication_role='replica';
      DELETE FROM public.affiliate_rules WHERE product_id IN (${ids});
      DELETE FROM public.affiliate_cocreator_rules WHERE product_id IN (${ids}); COMMIT;`);
    sql(`DELETE FROM public.coupons WHERE oto_offer_id IN (SELECT id FROM public.oto_offers WHERE source_product_id IN (${ids}));
      DELETE FROM public.business_events WHERE product_id IN (${ids});
      DELETE FROM public.payment_transactions WHERE product_id IN (${ids});
      DELETE FROM public.admin_actions WHERE details->>'product_id' IN (${ids});
      DELETE FROM public.oto_offers WHERE source_product_id IN (${ids});
      DELETE FROM public.bundle_items WHERE bundle_product_id IN (${ids});
      DELETE FROM public.products WHERE id IN (${ids});`);
  }
  for (const id of users) await db.auth.admin.deleteUser(id);
});

export interface Account { id: string; email: string; client: SupabaseClient }

/** A confirmed account with its own signed-in client (role `authenticated`). */
export async function account(options: { admin?: boolean; confirmed?: boolean } = {}): Promise<Account> {
  const email = `rows-${randomUUID()}@example.com`, password = randomUUID();
  const created = await db.auth.admin.createUser({ email, password, email_confirm: options.confirmed ?? true });
  if (created.error) throw created.error;
  const id = created.data.user.id;
  users.push(id);
  if (options.admin) sql(`INSERT INTO public.admin_users(user_id) VALUES('${id}') ON CONFLICT DO NOTHING;`);
  const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  if (options.confirmed ?? true) {
    const signed = await client.auth.signInWithPassword({ email, password });
    if (signed.error) throw signed.error;
  }
  return { id, email, client };
}

export async function product(values: Record<string, unknown> = {}) {
  const { data, error } = await db.from('products').insert({ name: 'Rows fixture', slug: `rows-${randomUUID().slice(0, 18)}`,
    price: 100, currency: 'PLN', is_active: true, vat_exempt: true, ...values }).select().single();
  if (error) throw error;
  products.push(data.id);
  return data;
}

export const trackCoupon = (id: string) => coupons.push(id);

/** A paid one-time order with its line item. */
export function order(productId: string, buyer: { id: string; email: string }, values: { status?: string } = {}) {
  const id = randomUUID(), session = `cs_test_${id.replaceAll('-', '')}`;
  sql(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,amount,currency,status,refunded_amount,refunded_at,refunded_by,refund_reason,metadata,paid_at)
      VALUES('${id}','${productId}','${buyer.id}','${buyer.email}','${session}',12300,'PLN','${values.status ?? 'completed'}',100,now(),'${buyer.id}','seller note','{"full_name":"Ann Buyer"}',now());
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
      VALUES('${id}','${productId}','main_product',1,123,123,'PLN','Rows fixture');`);
  return { id, session };
}

/** Days of access the account holds for the product: null = no end, undefined = none. */
export function days(userId: string, productId: string): number | null | undefined {
  const found = sql(`SELECT coalesce(round(extract(epoch FROM access_expires_at - now())/86400)::text,'forever')
    FROM public.user_product_access WHERE user_id='${userId}' AND product_id='${productId}';`);
  return found === '' ? undefined : found === 'forever' ? null : Number(found);
}
