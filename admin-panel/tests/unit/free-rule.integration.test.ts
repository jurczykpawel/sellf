/**
 * One rule for "free" and for the seller's minimum, checked in the database as a buyer and a guest.
 *
 * REQUIRES: Supabase running locally (npx supabase start)
 * @see supabase/migrations/20261222120000_release_2026_12_6.sql
 */
import { execFileSync } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isFreeProduct } from '@/lib/checkout-modules/profile';
import { minimumChargeAmount } from '@/lib/currency/minor-units';
import { getTestDatabaseContainer } from '../helpers/database-container';

const URL_ = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const OPTS = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY!, OPTS);
const guest = createClient(URL_, ANON, OPTS);
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const DAY = 86_400_000;
const products: string[] = [];
const users: string[] = [];
const coupons: string[] = [];

async function product(fields: Record<string, unknown> = {}) {
  const slug = `rule-${RUN}-${products.length}`;
  const { data, error } = await admin.from('products')
    .insert({ name: slug, slug, price: 0, currency: 'PLN', is_active: true, ...fields }).select('id, slug, currency').single();
  if (error) throw error;
  products.push(data.id);
  return data;
}
async function buyer() {
  const email = `rule-${RUN}-${users.length}@example.com`, password = 'rule-Test-123!';
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  users.push(created.data.user.id);
  const client = createClient(URL_, ANON, OPTS);
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return { id: created.data.user.id, email, client };
}
async function coupon(type: 'percentage' | 'fixed', value: number) {
  const code = `RULE${coupons.length}${Math.random().toString(36).slice(2, 10)}`.toUpperCase();
  const { data, error } = await admin.from('coupons')
    .insert({ code, discount_type: type, discount_value: value, ...(type === 'fixed' ? { currency: 'PLN' } : {}) }).select('id').single();
  if (error) throw error;
  coupons.push(data.id);
  return code;
}
async function claim(client: SupabaseClient, slug: string, code?: string): Promise<boolean> {
  const { data, error } = await client.rpc('grant_free_product_access', { product_slug_param: slug, ...(code ? { coupon_code_param: code } : {}) });
  if (error) throw error;
  return data as boolean;
}
async function accessCount(userId: string, productId: string) {
  const { count, error } = await admin.from('user_product_access').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('product_id', productId);
  if (error) throw error;
  return count;
}
function sql(body: string) {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'],
    { input: body, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

afterAll(async () => {
  await admin.from('coupon_redemptions').delete().in('coupon_id', coupons);
  await admin.from('coupons').delete().in('id', coupons);
  await admin.from('order_bumps').delete().in('main_product_id', products);
  await admin.from('user_product_access').delete().in('product_id', products);
  await admin.from('products').delete().in('id', products);
  for (const id of users) await admin.auth.admin.deleteUser(id).catch(() => {});
});

// Rule A: the same table for the claim RPC, the pending-grant predicate, the insert policy and the TypeScript twin.
const CASES = [
  { name: 'price 0', fields: { price: 0 }, free: true },
  { name: 'pay-what-you-want, price 0, minimum 0', fields: { price: 0, allow_custom_price: true, custom_price_min: 0 }, free: true },
  { name: 'pay-what-you-want, price 20, minimum 0', fields: { price: 20, allow_custom_price: true, custom_price_min: 0 }, free: true },
  { name: 'tip jar: price 0, minimum 1', fields: { price: 0, allow_custom_price: true, custom_price_min: 1 }, free: false },
  { name: 'pay-what-you-want, price 0, no minimum set', fields: { price: 0, allow_custom_price: true, custom_price_min: null }, free: false },
  { name: 'paid', fields: { price: 20 }, free: false },
  { name: 'event with price 0', fields: { price: 0, event_mode: true }, free: false },
] as const;

describe('free product rule', () => {
  let user: Awaited<ReturnType<typeof buyer>>;
  beforeAll(async () => { user = await buyer(); });

  it.each(CASES)('$name: free=$free in every place that decides it', async ({ fields, free }) => {
    const p = await product(fields);
    expect(isFreeProduct({ event_mode: false, allow_custom_price: false, custom_price_min: null, ...fields })).toBe(free);
    const claimable = await admin.rpc('is_free_claimable_product', { p_product_id: p.id });
    expect(claimable.data).toBe(free);
    // The insert policy, evaluated as the buyer (the table grant is opened only inside this rolled-back transaction).
    const inserted = sql(`BEGIN;
      GRANT INSERT ON public.user_product_access TO authenticated;
      SET LOCAL ROLE authenticated;
      SET LOCAL request.jwt.claims='{"role":"authenticated","sub":"${user.id}"}';
      DO $$ BEGIN INSERT INTO public.user_product_access(user_id,product_id) VALUES('${user.id}','${p.id}');
        PERFORM set_config('rule.inserted','true',true);
      EXCEPTION WHEN insufficient_privilege THEN PERFORM set_config('rule.inserted','false',true); END $$;
      SELECT current_setting('rule.inserted');
      ROLLBACK;`);
    expect(inserted).toBe(String(free));
    expect(await claim(user.client, p.slug)).toBe(free);
    expect(await accessCount(user.id, p.id)).toBe(free ? 1 : 0);
  });

  it('a fixed coupon gives a product free only when it covers both the price and the minimum', async () => {
    const tip = await product({ price: 0, allow_custom_price: true, custom_price_min: 5 });
    expect(await claim((await buyer()).client, tip.slug, await coupon('fixed', 4))).toBe(false);
    expect(await claim((await buyer()).client, tip.slug, await coupon('fixed', 5))).toBe(true);
    const priced = await product({ price: 20, allow_custom_price: true, custom_price_min: 5 });
    expect(await claim((await buyer()).client, priced.slug, await coupon('fixed', 19))).toBe(false);
    expect(await claim((await buyer()).client, priced.slug, await coupon('fixed', 20))).toBe(true);
  });

  it('an event is not given by a full-discount coupon either', async () => {
    const event = await product({ price: 0, event_mode: true });
    expect(await claim((await buyer()).client, event.slug, await coupon('percentage', 100))).toBe(false);
  });
});
