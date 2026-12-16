/** Approving a refund request counts against the hourly refund limit of whoever approves: the panel
 * (signed-in admin) 50 per hour, an API key 10 per hour (owner decision 15.12.2026). An approval refused by
 * the limit answers 429 RATE_LIMITED with Retry-After and leaves the request pending.
 * REQUIRES: Supabase running locally.
 * @see src/app/api/v1/refund-requests/[id]/route.ts @see src/lib/rate-limiting.ts
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { IssueRefundInput } from '@/lib/refunds/issue';

const h = vi.hoisted(() => ({ db: null as SupabaseClient<Database> | null, actor: '', method: 'session', inputs: [] as IssueRefundInput[] }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({ supabase: h.db, admin: { userId: h.actor }, method: h.method, apiKey: { id: 'key-1' } }) }));
vi.mock('@/lib/refunds/issue', async original => ({ ...await original<typeof import('@/lib/refunds/issue')>(),
  issueRefund: async (input: IssueRefundInput) => { h.inputs.push(input); return { ok: false, error: 'rate_limited', retryAfterSeconds: 1250 }; } }));
import { createAdminClient } from '@/lib/supabase/admin';
import { RATE_LIMITS } from '@/lib/rate-limiting';
import { PATCH } from '@/app/api/v1/refund-requests/[id]/route';

const db = createAdminClient(); h.db = db;
let tx: string, product: string, request: string;

beforeEach(async () => {
  tx = randomUUID(); product = randomUUID(); request = randomUUID(); h.inputs.length = 0;
  const user = await db.auth.admin.createUser({ email: `limit-${tx}@example.com`, email_confirm: true });
  expect(user.error).toBeNull(); h.actor = user.data.user!.id;
  expect((await db.from('admin_users').upsert({ user_id: h.actor })).error).toBeNull();
  expect((await db.from('products').insert({ id: product, name: 'Limit course', slug: product, price: 100, currency: 'PLN', is_refundable: true })).error).toBeNull();
});
async function placeRequest(provider: 'stripe' | 'bank_transfer') {
  const stripe = provider === 'stripe'
    ? { stripe_payment_intent_id: `pi_${tx.replaceAll('-', '')}`, session_id: `cs_${tx.replaceAll('-', '')}` } : { pricing_snapshot_version: 1 };
  expect((await db.from('payment_transactions').insert({ id: tx, product_id: product, customer_email: 'buyer@example.com', amount: 10000, currency: 'PLN',
    status: 'completed', payment_provider: provider, ...stripe })).error).toBeNull();
  expect((await db.from('refund_requests').insert({ id: request, transaction_id: tx, product_id: product, customer_email: 'buyer@example.com',
    requested_amount: 3000, currency: 'PLN', status: 'pending' })).error).toBeNull();
}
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

// A Stripe approval is marked approved before the refund and reopened when none was made; a bank transfer
// approval is decided with the refund. (A real API key would be needed for the Stripe decision as API key.)
it.each([
  ['session', 'stripe', RATE_LIMITS.PANEL_REFUND],
  ['session', 'bank_transfer', RATE_LIMITS.PANEL_REFUND],
  ['api_key', 'bank_transfer', RATE_LIMITS.ADMIN_REFUND],
] as const)('an approval through %s (%s) counts against its own hourly limit and over it answers 429 and stays pending', async (method, provider, limit) => {
  h.method = method;
  await placeRequest(provider);
  const response = await approve();
  expect(h.inputs[0]?.limitNewRefunds, `${response.status} ${await response.clone().text()}`).toEqual(limit);
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('1250');
  expect((await response.json()).error).toMatchObject({ code: 'RATE_LIMITED', details: { reason: ['rate_limited'] } });
  expect((await db.from('refund_requests').select('status').eq('id', request).single()).data?.status).toBe('pending');
});

it('a request decided meanwhile (expected_status differs) answers 409 request_not_open before any refund slot is taken', async () => {
  h.method = 'session';
  await placeRequest('bank_transfer');
  const response = await PATCH(new NextRequest(`http://localhost/api/v1/refund-requests/${request}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'approve', bank_transfer_sent: true, expected_status: 'approved' }),
  }), { params: Promise.resolve({ id: request }) });
  expect(response.status).toBe(409);
  expect((await response.json()).error.details.reason).toEqual(['request_not_open']);
  expect(h.inputs).toHaveLength(0);
});
