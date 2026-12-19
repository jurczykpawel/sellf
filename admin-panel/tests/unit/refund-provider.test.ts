import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ row: { payment_provider: 'bank_transfer', stripe_payment_intent_id: null as string | null, status: 'completed', amount: 1000, refunded_amount: 0 }, stripe: vi.fn(), client: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({ admin: { userId: 'admin' }, supabase: mocks.client() }) }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: mocks.stripe }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.client, createPlatformClient: () => ({ from: () => ({ insert: async () => ({ error: null }) }) }) }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApiWithRequest: async () => ({ user: { id: 'admin' } }) }));
vi.mock('@/lib/rate-limiting', () => ({ takeRateLimitSlot: async () => ({ allowed: true, retryAfterSeconds: 0 }), RATE_LIMITS: { ADMIN_REFUND: { actionType: 'admin_refund', maxRequests: 10, windowMinutes: 60 }, PANEL_REFUND: { actionType: 'panel_refund', maxRequests: 50, windowMinutes: 60 } } }));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: async (fn: (ctx: unknown) => unknown) => fn({ user: { id: 'admin' }, dataClient: mocks.client() }) }));
import { POST } from '@/app/api/admin/payments/refund/route';
import { POST as refundV1 } from '@/app/api/v1/payments/[id]/refund/route';
import { PATCH as reviewRequest } from '@/app/api/v1/refund-requests/[id]/route';
import { processRefund } from '@/lib/actions/payment';
import { issueRefund } from '@/lib/refunds/issue';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.row.payment_provider = 'bank_transfer';
  mocks.row.stripe_payment_intent_id = null;
  const reads = (row: object) => {
    const query = { select: () => query, eq: () => query, in: () => query, gte: () => query, limit: async () => ({ data: [], error: null }), single: async () => ({ data: row, error: null }), maybeSingle: async () => ({ data: row, error: null }) };
    return query;
  };
  // A pending refund request for the order, read by the approval route before the order itself.
  const request = { status: 'pending', requested_amount: 1000, transaction_id: 'tx' };
  mocks.client.mockReturnValue({ from: (table: string) => reads(table === 'refund_requests' ? request : mocks.row), rpc: mocks.rpc });
  mocks.rpc.mockResolvedValue({ data: { success: true, replayed: false, refundId: 'tr-1', amount: 1000, currency: 'PLN', status: 'refunded', totalRefunded: 1000 }, error: null });
  mocks.stripe.mockRejectedValue(new Error('No Stripe configuration'));
});
it('asks the seller to send a bank transfer refund first via the admin route', async () => {
  const result = await POST(new NextRequest('http://localhost/api/admin/payments/refund', { method: 'POST', body: JSON.stringify({ transactionId: 'tx' }) }));
  expect(result.status).toBe(400);
  expect((await result.json()).error).toMatch(/bank transfer/i);
  expect(mocks.stripe).not.toHaveBeenCalled();
});
it('asks the seller to send a bank transfer refund first via the panel action', async () => {
  const result = await processRefund({ transactionId: 'tx' });
  expect(result).toMatchObject({ success: false, errorCode: 'transfer_not_confirmed' });
  expect(mocks.stripe).not.toHaveBeenCalled();
});

it('asks the seller to send a bank transfer refund first via API v1', async () => {
  const id = '11111111-2222-4333-8444-555555555555';
  const result = await refundV1(new NextRequest(`http://localhost/api/v1/payments/${id}/refund`, { method: 'POST', body: '{}' }), { params: Promise.resolve({ id }) });
  expect(result.status).toBe(400);
  expect((await result.json()).error.message).toMatch(/bank transfer/i);
  expect(mocks.stripe).not.toHaveBeenCalled();
});

it('allows a transfer order settled online to reach the Stripe refund operation', async () => {
  mocks.row.stripe_payment_intent_id = 'pi_settled_online';
  const result = await processRefund({ transactionId: 'tx' });
  expect(mocks.stripe).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ success: false, errorCode: 'payment_system_unavailable' });
});

it('records a bank transfer refund the seller confirmed, without Stripe', async () => {
  const id = '11111111-2222-4333-8444-555555555555';
  const result = await refundV1(new NextRequest(`http://localhost/api/v1/payments/${id}/refund`, { method: 'POST', body: JSON.stringify({ bank_transfer_sent: true }) }), { params: Promise.resolve({ id }) });
  expect(result.status).toBe(200);
  expect((await result.json()).data.refund).toMatchObject({ id: 'tr-1', method: 'bank_transfer', amount: 1000 });
  // No amount: the database refunds the rest under the order's lock, so a repeat is recognized first.
  expect(mocks.rpc).toHaveBeenCalledWith('record_transfer_refund', expect.objectContaining({ p_amount: undefined, p_source: 'api', p_window_seconds: 600 }));
  expect(mocks.stripe).not.toHaveBeenCalled();
});

it('records the listed reason of a bank transfer refund apart from the seller note', async () => {
  const result = await issueRefund({
    db: mocks.client(), transactionId: 'tx', amount: 1000, reason: 'requested_by_customer', note: 'Sent back on Monday',
    source: 'refund_request', refundRequestId: 'rq-1', adminId: 'admin', actor: { type: 'user', id: 'admin' }, bankTransferSent: true,
  });
  expect(mocks.rpc).toHaveBeenCalledWith('record_transfer_refund', expect.objectContaining({ p_reason: 'requested_by_customer', p_note: 'Sent back on Monday' }));
  expect(result).toMatchObject({ ok: true, refund: { reason: 'requested_by_customer' } });
});

describe('an order paid outside Sellf (history import)', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  beforeEach(() => { mocks.row.payment_provider = 'import'; });

  it('API v1 asks to confirm the refund made outside Sellf, not a bank transfer', async () => {
    const result = await refundV1(new NextRequest(`http://localhost/api/v1/payments/${id}/refund`, { method: 'POST', body: '{}' }), { params: Promise.resolve({ id }) });
    expect(result.status).toBe(400);
    const { error } = await result.json();
    expect(error.details.reason).toEqual(['external_refund_not_confirmed']);
    expect(error.message).toMatch(/outside Sellf/);
    expect(error.message).not.toMatch(/bank transfer|your bank/i);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('the admin route and the panel action name the same refusal', async () => {
    const admin = await POST(new NextRequest('http://localhost/api/admin/payments/refund', { method: 'POST', body: JSON.stringify({ transactionId: 'tx' }) }));
    expect(admin.status).toBe(400);
    const body = await admin.json();
    expect(body).toMatchObject({ code: 'external_refund_not_confirmed' });
    expect(body.error).toMatch(/outside Sellf/);
    expect(await processRefund({ transactionId: 'tx' })).toMatchObject({ success: false, errorCode: 'external_refund_not_confirmed' });
  });

  it('the approval of a refund request asks to confirm the refund made outside Sellf', async () => {
    const result = await reviewRequest(new NextRequest(`http://localhost/api/v1/refund-requests/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'approve' }),
    }), { params: Promise.resolve({ id }) });
    const { error } = await result.json();
    expect(error.details?.reason, JSON.stringify(error)).toEqual(['external_refund_not_confirmed']);
    expect(error.message).toMatch(/outside Sellf/);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
