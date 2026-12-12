/** Approving a refund request without an amount returns what the buyer asked for, never more.
 * Stripe and bank transfer orders follow the same rule. REQUIRES: Supabase running locally.
 * @see src/lib/refunds/flow.ts (approvalRefundAmount)
 * @see src/app/api/v1/refund-requests/[id]/route.ts
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

const h = vi.hoisted(() => ({ db: null as SupabaseClient<Database> | null, actor: '', stripeAmounts: [] as number[] }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({ supabase: h.db, admin: { userId: h.actor }, method: 'session' }) }));
vi.mock('@/lib/stripe/instance-marker', () => ({ stripeInstanceMetadata: async () => ({ sellf_instance: 'test' }) }));
vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: async () => ({
    refunds: {
      list: async () => ({ data: [] }),
      create: async (params: { amount: number; metadata: Record<string, string> }) => {
        h.stripeAmounts.push(params.amount);
        return { id: `re_w389_${h.stripeAmounts.length}`, amount: params.amount, currency: 'pln', status: 'succeeded', created: Math.floor(Date.now() / 1000), metadata: params.metadata, reason: null };
      },
    },
  }),
}));
import { createAdminClient } from '@/lib/supabase/admin';
import { PATCH } from '@/app/api/v1/refund-requests/[id]/route';

const db = createAdminClient(); h.db = db;
let tx: string, product: string, request: string;

function approve(body: Record<string, unknown> = {}) {
  return PATCH(new NextRequest(`http://localhost/api/v1/refund-requests/${request}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'approve', ...body }),
  }), { params: Promise.resolve({ id: request }) });
}

async function order(provider: 'stripe' | 'bank_transfer', requested: number, refundedBefore = 0) {
  const stripe = provider === 'stripe';
  expect((await db.from('payment_transactions').insert({ id: tx, product_id: product, customer_email: 'buyer@example.com', amount: 10000, currency: 'PLN',
    status: refundedBefore ? 'partially_refunded' : 'completed', refunded_amount: refundedBefore, payment_provider: provider, pricing_snapshot_version: stripe ? null : 1,
    session_id: stripe ? `cs_${tx.replaceAll("-", "")}` : null, stripe_payment_intent_id: stripe ? `pi_${tx.replaceAll('-', '')}` : null })).error).toBeNull();
  expect((await db.from('refund_requests').insert({ id: request, transaction_id: tx, product_id: product, customer_email: 'buyer@example.com',
    requested_amount: requested, currency: 'PLN', status: 'pending' })).error).toBeNull();
}
const refunded = async () => (await db.from('payment_transactions').select('refunded_amount').eq('id', tx).single()).data?.refunded_amount;

beforeEach(async () => {
  tx = randomUUID(); product = randomUUID(); request = randomUUID(); h.stripeAmounts = [];
  const user = await db.auth.admin.createUser({ email: `w389-${tx}@example.com`, email_confirm: true });
  expect(user.error).toBeNull(); h.actor = user.data.user!.id;
  expect((await db.from('admin_users').upsert({ user_id: h.actor })).error).toBeNull();
  expect((await db.from('products').insert({ id: product, name: 'W389 course', slug: product, price: 100, currency: 'PLN', is_refundable: true, seller_id: h.actor })).error).toBeNull();
});
afterEach(async () => {
  await db.from('refund_requests').delete().eq('id', request);
  await db.from('payment_transactions').delete().eq('id', tx);
  await db.from('products').delete().eq('id', product);
  await db.from('admin_users').delete().eq('user_id', h.actor);
  await db.auth.admin.deleteUser(h.actor);
});

describe('refund request approved without an amount', () => {
  it('Stripe: a request for 30 of 100 refunds 30', async () => {
    await order('stripe', 3000);
    const response = await approve();
    expect(response.status, await response.clone().text()).toBe(200);
    expect(h.stripeAmounts).toEqual([3000]);
    expect(await refunded()).toBe(3000);
  });

  it('bank transfer: a request for 30 of 100 records 30', async () => {
    await order('bank_transfer', 3000);
    const response = await approve({ bank_transfer_sent: true });
    expect(response.status, await response.clone().text()).toBe(200);
    expect((await response.json()).data).toMatchObject({ refund_method: 'bank_transfer', refunded_amount: 3000 });
    expect(await refunded()).toBe(3000);
  });

  it('a request for the whole order refunds what is still refundable', async () => {
    await order('stripe', 10000, 2500);
    expect((await approve()).status).toBe(200);
    expect(h.stripeAmounts).toEqual([7500]);
  });

  it('a request larger than what is left refunds only the rest', async () => {
    await order('stripe', 6000, 5000);
    expect((await approve()).status).toBe(200);
    expect(h.stripeAmounts).toEqual([5000]);
  });

  it('an explicit amount from the seller wins, also above the request', async () => {
    await order('stripe', 3000);
    expect((await approve({ amount: 4500 })).status).toBe(200);
    expect(h.stripeAmounts).toEqual([4500]);
  });
});
