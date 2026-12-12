/** W365: approving a refund request for an order that was never paid is refused, so it cannot block a later real refund.
 * REQUIRES: Supabase running locally.
 * @see src/app/api/v1/refund-requests/[id]/route.ts
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

const h = vi.hoisted(() => ({ db: null as SupabaseClient<Database> | null, actor: '', stripeCalls: 0 }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({ supabase: h.db, admin: { userId: h.actor }, method: 'session' }) }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({ refunds: { create: async () => { h.stripeCalls++; throw new Error('unexpected Stripe refund'); } } }) }));
import { createAdminClient } from '@/lib/supabase/admin';
import { PATCH } from '@/app/api/v1/refund-requests/[id]/route';

const db = createAdminClient(); h.db = db;
let tx: string, product: string, request: string;

function patch(action: 'approve' | 'reject') {
  return PATCH(new NextRequest(`http://localhost/api/v1/refund-requests/${request}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
  }), { params: Promise.resolve({ id: request }) });
}

beforeEach(async () => {
  tx = randomUUID(); product = randomUUID(); request = randomUUID(); h.stripeCalls = 0;
  const user = await db.auth.admin.createUser({ email: `w365-${tx}@example.com`, email_confirm: true });
  expect(user.error).toBeNull(); h.actor = user.data.user!.id;
  expect((await db.from('products').insert({ id: product, name: 'W365 course', slug: product, price: 47, currency: 'PLN', is_refundable: true, seller_id: h.actor })).error).toBeNull();
  expect((await db.from('payment_transactions').insert({ id: tx, product_id: product, customer_email: 'buyer@example.com', amount: 4700, currency: 'PLN',
    status: 'awaiting_payment', payment_provider: 'bank_transfer', pricing_snapshot_version: 1 })).error).toBeNull();
  expect((await db.from('refund_requests').insert({ id: request, transaction_id: tx, product_id: product, customer_email: 'buyer@example.com',
    requested_amount: 4700, currency: 'PLN', status: 'pending' })).error).toBeNull();
});
afterEach(async () => {
  await db.from('payment_transactions').delete().eq('id', tx);
  await db.from('products').delete().eq('id', product);
  await db.auth.admin.deleteUser(h.actor);
});

describe('refund request approval for an unpaid transfer order', () => {
  it('is refused with a reason the panel can show, and the request stays pending', async () => {
    const response = await patch('approve');

    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatchObject({ code: 'CONFLICT', details: { reason: ['payment_not_refundable'] } });
    expect((await db.from('refund_requests').select('status').eq('id', request).single()).data?.status).toBe('pending');
    expect((await db.from('payment_transactions').select('status, refunded_amount').eq('id', tx).single()).data)
      .toEqual({ status: 'awaiting_payment', refunded_amount: 0 });
    expect((await db.from('business_events').select('id').eq('event_type', 'refund.request_approved').eq('payload->refundRequest->>id', request)).data).toEqual([]);
    expect(h.stripeCalls).toBe(0);
  });

  it('can still be rejected', async () => {
    const response = await patch('reject');

    expect(response.status, await response.clone().text()).toBe(200);
    expect((await db.from('refund_requests').select('status').eq('id', request).single()).data?.status).toBe('rejected');
  });
});
