/**
 * Coupon statistics add discounts per order currency: a percentage coupon used in PLN and EUR
 * orders reports two totals, never one number mixing both.
 * @see src/app/api/v1/coupons/[id]/stats/route.ts
 */
import { NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

vi.mock('@/lib/api', async original => {
  const actual = await original<typeof import('@/lib/api')>();
  return { ...actual, authenticate: async () => ({ method: 'api_key', scopes: [actual.API_SCOPES.COUPONS_READ], supabase: createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!) }) };
});
import { GET } from '@/app/api/v1/coupons/[id]/stats/route';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const tag = crypto.randomUUID().slice(0, 8);
let couponId: string; let productId: string; const txs: string[] = [];

async function checked<T>({ data, error }: { data: T; error: unknown }): Promise<NonNullable<T>> { if (error) throw error; return data!; }

beforeAll(async () => {
  productId = (await checked(await db.from('products').insert({ name: `Stats ${tag}`, slug: `coupon-stats-${tag}`, price: 100, currency: 'PLN', is_active: true }).select('id').single())).id;
  couponId = (await checked(await db.from('coupons').insert({ code: `STATS_${tag}`, discount_type: 'percentage', discount_value: 20 }).select('id').single())).id;
  const orders: [string, number][] = [['PLN', 20], ['PLN', 10], ['EUR', 5]];
  for (const [i, [currency, discount]] of orders.entries()) {
    const tx = await checked(await db.from('payment_transactions').insert({
      product_id: productId, customer_email: `coupon-stats-${tag}-${i}@example.com`, amount: 8000, currency, status: 'completed',
      payment_provider: 'stripe', session_id: `cs_stats_${tag}_${i}`, stripe_payment_intent_id: `pi_stats_${tag}_${i}`,
    }).select('id').single());
    txs.push(tx.id);
    await checked(await db.from('coupon_redemptions').insert({ coupon_id: couponId, customer_email: `coupon-stats-${tag}-${i}@example.com`, transaction_id: tx.id, discount_amount: discount }).select('id'));
  }
});
afterAll(async () => {
  await db.from('coupon_redemptions').delete().eq('coupon_id', couponId);
  await db.from('payment_transactions').delete().in('id', txs);
  await db.from('coupons').delete().eq('id', couponId);
  await db.from('products').delete().eq('id', productId);
});

it('reports discount totals per order currency', async () => {
  const response = await GET(new NextRequest(`http://localhost/api/v1/coupons/${couponId}/stats`), { params: Promise.resolve({ id: couponId }) });
  expect(response.status).toBe(200);
  const { data } = await response.json();
  const sorted = (rows: { currency: string | null; amount: number }[]) => [...rows].sort((a, b) => String(a.currency).localeCompare(String(b.currency)));
  expect(sorted(data.summary.total_discount_by_currency)).toEqual([{ currency: 'EUR', amount: 5 }, { currency: 'PLN', amount: 30 }]);
  // One number across currencies would mean nothing.
  expect(data.summary.total_discount_amount).toBeNull();
  expect(data.recent_redemptions.map((r: { currency: string }) => r.currency).sort()).toEqual(['EUR', 'PLN', 'PLN']);
  const today = data.daily_usage.at(-1);
  expect(today.count).toBe(3);
  expect(sorted(today.amount_by_currency)).toEqual([{ currency: 'EUR', amount: 5 }, { currency: 'PLN', amount: 30 }]);
  expect(today.amount).toBeNull();
  const product = data.usage_by_product.find((p: { product_id: string }) => p.product_id === productId);
  expect(product.count).toBe(3);
  expect(sorted(product.amount_by_currency)).toEqual([{ currency: 'EUR', amount: 5 }, { currency: 'PLN', amount: 30 }]);
  expect(product.amount).toBeNull();
});
