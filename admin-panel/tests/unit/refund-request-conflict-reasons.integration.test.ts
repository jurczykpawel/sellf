/** An approval refused because the order changed names what changed, so the panel can say it:
 * a smaller refundable rest, a request decided meanwhile, or an order that cannot be refunded at all.
 * REQUIRES: Supabase running locally.
 * @see src/app/api/v1/refund-requests/[id]/route.ts
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

const h = vi.hoisted(() => ({ db: null as SupabaseClient<Database> | null, actor: '', refusal: '' }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({ supabase: h.db, admin: { userId: h.actor }, method: 'session' }) }));
// The refusal comes from the refund itself: another refund or decision landed between the checks and the write.
vi.mock('@/lib/refunds/issue', () => ({ issueRefund: async () => ({ ok: false, error: h.refusal }) }));
import { createAdminClient } from '@/lib/supabase/admin';
import { PATCH } from '@/app/api/v1/refund-requests/[id]/route';

const db = createAdminClient(); h.db = db;
let tx: string, product: string, request: string;

beforeEach(async () => {
  tx = randomUUID(); product = randomUUID(); request = randomUUID();
  const user = await db.auth.admin.createUser({ email: `conflict-${tx}@example.com`, email_confirm: true });
  expect(user.error).toBeNull(); h.actor = user.data.user!.id;
  expect((await db.from('admin_users').upsert({ user_id: h.actor })).error).toBeNull();
  expect((await db.from('products').insert({ id: product, name: 'Conflict course', slug: product, price: 100, currency: 'PLN', is_refundable: true })).error).toBeNull();
  expect((await db.from('payment_transactions').insert({ id: tx, product_id: product, customer_email: 'buyer@example.com', amount: 10000, currency: 'PLN',
    status: 'completed', payment_provider: 'bank_transfer', pricing_snapshot_version: 1 })).error).toBeNull();
  expect((await db.from('refund_requests').insert({ id: request, transaction_id: tx, product_id: product, customer_email: 'buyer@example.com',
    requested_amount: 3000, currency: 'PLN', status: 'pending' })).error).toBeNull();
});
afterEach(async () => {
  await db.from('refund_requests').delete().eq('id', request);
  await db.from('payment_transactions').delete().eq('id', tx);
  await db.from('products').delete().eq('id', product);
  await db.from('admin_users').delete().eq('user_id', h.actor);
  await db.auth.admin.deleteUser(h.actor);
});

const approve = () => PATCH(new NextRequest(`http://localhost/api/v1/refund-requests/${request}`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'approve', bank_transfer_sent: true }),
}), { params: Promise.resolve({ id: request }) });

it.each([
  ['exceeds_remaining', 'amount_exceeds_refundable'],
  ['request_not_open', 'request_not_open'],
  ['not_refundable', 'payment_not_refundable'],
])('a refund refused with %s answers 409 %s', async (refusal, reason) => {
  h.refusal = refusal;
  const response = await approve();
  expect(response.status).toBe(409);
  expect((await response.json()).error.details.reason).toEqual([reason]);
});

it('a request decided before the approval names request_not_open', async () => {
  expect((await db.from('refund_requests').update({ status: 'approved' }).eq('id', request)).error).toBeNull();
  const response = await approve();
  expect((await response.json()).error, String(response.status)).toMatchObject({ details: { reason: ['request_not_open'] } });
});

// A dialog opened on a pending request sends the status it showed. When another admin rejected the request
// meanwhile, the stale dialog must not approve it (and refund the money) without the seller seeing that first.
it('an approval from a dialog that still shows the request as pending is refused after a rejection', async () => {
  expect((await db.from('refund_requests').update({ status: 'rejected' }).eq('id', request)).error).toBeNull();
  h.refusal = 'unexpected_refund_attempt';
  const response = await PATCH(new NextRequest(`http://localhost/api/v1/refund-requests/${request}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'approve', bank_transfer_sent: true, expected_status: 'pending' }),
  }), { params: Promise.resolve({ id: request }) });
  expect(response.status).toBe(409);
  expect((await response.json()).error.details.reason).toEqual(['request_not_open']);
  expect((await db.from('refund_requests').select('status').eq('id', request).single()).data?.status).toBe('rejected');
});

it('expected_status accepts only a request status', async () => {
  const response = await PATCH(new NextRequest(`http://localhost/api/v1/refund-requests/${request}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'reject', expected_status: 'anything' }),
  }), { params: Promise.resolve({ id: request }) });
  expect(response.status).toBe(400);
});

it('a card refund still in progress from an earlier approval answers 409 request_in_progress and keeps the request approved', async () => {
  expect((await db.from('payment_transactions').update({ payment_provider: 'stripe', session_id: `pi_${tx.replaceAll('-', '')}`, stripe_payment_intent_id: `pi_${tx.replaceAll('-', '')}` })
    .eq('id', tx)).error).toBeNull();
  h.refusal = 'request_in_progress';
  const response = await PATCH(new NextRequest(`http://localhost/api/v1/refund-requests/${request}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'approve' }),
  }), { params: Promise.resolve({ id: request }) });
  expect(response.status).toBe(409);
  expect((await response.json()).error.details.reason).toEqual(['request_in_progress']);
  const saved = await db.from('refund_requests').select('status').eq('id', request).single();
  expect(saved.data?.status).toBe('approved');
});

it('a card refund Stripe may or may not have taken keeps the request approved and says so', async () => {
  expect((await db.from('payment_transactions').update({ payment_provider: 'stripe', session_id: `pi_${tx.replaceAll('-', '')}`, stripe_payment_intent_id: `pi_${tx.replaceAll('-', '')}` })
    .eq('id', tx)).error).toBeNull();
  h.refusal = 'outcome_unknown';
  const response = await PATCH(new NextRequest(`http://localhost/api/v1/refund-requests/${request}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'approve' }),
  }), { params: Promise.resolve({ id: request }) });
  expect((await response.json()).error.details.reason).toEqual(['refund_outcome_unknown']);
  expect((await db.from('refund_requests').select('status').eq('id', request).single()).data?.status).toBe('approved');
});
