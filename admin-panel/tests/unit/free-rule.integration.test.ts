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
import { claimAs } from '../helpers/free-claim';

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
  const { data, error } = await claimAs(client, { product_slug_param: slug, ...(code ? { coupon_code_param: code } : {}) });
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

  it('without a set minimum a fixed coupon has to cover the smallest payment of the currency', async () => {
    const open = await product({ price: 0, allow_custom_price: true, custom_price_min: null });
    expect(await claim((await buyer()).client, open.slug, await coupon('fixed', 1))).toBe(false);
    expect(await claim((await buyer()).client, open.slug, await coupon('fixed', minimumChargeAmount('PLN')))).toBe(true);
  });

  it('an event is not given by a full-discount coupon either', async () => {
    const event = await product({ price: 0, event_mode: true });
    expect(await claim((await buyer()).client, event.slug, await coupon('percentage', 100))).toBe(false);
  });
});

describe('free claim in the database', () => {
  it('a product with a required field is claimed only with a saved request of this account', async () => {
    const fields = [{ id: 'company', type: 'text', label: 'Company', required: true }];
    const p = await product({ custom_checkout_fields: fields });
    const direct = await buyer();
    expect(await claim(direct.client, p.slug)).toBe(false);
    expect(await accessCount(direct.id, p.id)).toBe(0);
    const prepared = await admin.rpc('prepare_free_grant', { p_email: direct.email, p_product_id: p.id, p_values: { company: 'ACME' } });
    expect(prepared.error).toBeNull();
    expect(await claim(direct.client, p.slug)).toBe(true);
    const row = await admin.from('user_product_access').select('custom_field_values').eq('user_id', direct.id).eq('product_id', p.id).single();
    expect(row.data?.custom_field_values).toEqual({ company: 'ACME' });
  });

  it('an account gets 20 coupon attempts an hour; a free product stays claimable', async () => {
    const paid = await product({ price: 50 });
    const free = await product();
    const user = await buyer();
    const good = await coupon('percentage', 100);
    for (let i = 0; i < 20; i++) expect(await claim(user.client, paid.slug, `WRONG${i}`)).toBe(false);
    expect(await claim(user.client, paid.slug, good)).toBe(false);
    expect(await claim(user.client, free.slug)).toBe(true);
  });

  it('a claim with a coupon for access already held answers false and leaves the coupon unused', async () => {
    const paid = await product({ price: 50 });
    const user = await buyer();
    await admin.from('user_product_access').insert({ user_id: user.id, product_id: paid.id });
    expect(await claim(user.client, paid.slug, await coupon('percentage', 100))).toBe(false);
    const used = await admin.from('coupon_redemptions').select('id').eq('user_id', user.id);
    expect(used.data).toEqual([]);
  });
});

describe('order bumps', () => {
  async function bumps(mainId: string, client: SupabaseClient = guest) {
    const { data, error } = await client.rpc('get_product_order_bumps', { product_id_param: mainId });
    if (error) throw error;
    return data as { bump_product_id: string; bump_price: number }[];
  }
  async function attach(mainId: string, bumpId: string, bumpPrice: number | null = null) {
    const { error } = await admin.from('order_bumps').insert({ main_product_id: mainId, bump_product_id: bumpId, bump_title: 'Add', bump_price: bumpPrice });
    if (error) throw error;
  }

  it('a pay-what-you-want add-on without a special price costs at least its minimum', async () => {
    const main = await product({ price: 40 });
    const tip = await product({ price: 0, allow_custom_price: true, custom_price_min: 5 });
    const gift = await product({ price: 0, allow_custom_price: true, custom_price_min: 5 });
    await attach(main.id, tip.id);
    await attach(main.id, gift.id, 0);
    const price = Object.fromEntries((await bumps(main.id)).map(b => [b.bump_product_id, b.bump_price]));
    expect(price).toEqual({ [tip.id]: 5, [gift.id]: 0 });
  });

  it.each([
    ['sold from tomorrow', { available_from: new Date(Date.now() + DAY).toISOString() }],
    ['sold until yesterday', { available_until: new Date(Date.now() - DAY).toISOString() }],
    ['inactive', { is_active: false }],
  ])('a guest sees no offer whose product is %s, as the add-on or as the main product', async (_name, hidden) => {
    const main = await product({ price: 40 });
    const later = await product({ price: 10, ...hidden });
    const shown = await product({ price: 10 });
    await attach(main.id, later.id);
    await attach(later.id, shown.id);
    expect(await bumps(main.id)).toEqual([]);
    expect(await bumps(later.id)).toEqual([]);
    const rows = await guest.from('order_bumps').select('id').in('main_product_id', [main.id, later.id]);
    expect(rows.error).toBeNull();
    expect(rows.data).toEqual([]);
    const all = await admin.from('order_bumps').select('id').in('main_product_id', [main.id, later.id]);
    expect(all.data).toHaveLength(2);
  });
});

describe('seller minimum on the main order line', () => {
  async function place(p: { id: string }, unitPrice: number, provider: 'stripe' | 'bank_transfer') {
    return admin.rpc('place_order', {
      p_order: { product_id: p.id, currency: 'PLN', payment_provider: provider, customer_email: `rule-${RUN}-order@example.com`, session_id: `cs_test_rule${Math.random().toString(36).slice(2)}` },
      p_lines: [{ product_id: p.id, item_type: 'main_product', quantity: 1, unit_price: unitPrice, total_price: unitPrice, discounted_total: unitPrice, currency: 'PLN', product_name: 'Line' }],
    });
  }

  it.each(['stripe', 'bank_transfer'] as const)('%s order below the minimum is refused', async (provider) => {
    const tip = await product({ price: 0, allow_custom_price: true, custom_price_min: 5 });
    const refused = await place(tip, 4, provider);
    expect(refused.error?.message).toContain('below the minimum');
  });

  it('an order at the minimum is placed; without a minimum the smallest payment of the currency applies', async () => {
    const tip = await product({ price: 0, allow_custom_price: true, custom_price_min: 5 });
    expect((await place(tip, 5, 'stripe')).error).toBeNull();
    const open = await product({ price: 0, allow_custom_price: true, custom_price_min: null });
    expect((await place(open, 1, 'stripe')).error?.message).toContain('below the minimum');
    expect((await place(open, minimumChargeAmount('PLN'), 'stripe')).error).toBeNull();
  });

  it('the database and the application agree on the smallest payment of every currency', () => {
    const codes = ['PLN', 'USD', 'EUR', 'GBP', 'JPY', 'KRW', 'CZK', 'HUF', 'AED', 'DKK', 'HKD', 'MXN', 'MYR', 'NOK', 'RON', 'SEK', 'THB', 'CHF', 'VND'];
    const rows = sql(codes.map(code => `SELECT '${code}', public.currency_minimum_charge('${code}');`).join('\n')).split('\n');
    expect(rows.map(r => Number(r.split('|')[1]))).toEqual(codes.map(minimumChargeAmount));
  });
});
