/**
 * A repeated refund request returns the refund it already made (panel, API v1, admin route).
 * API v1 also refuses a request body it cannot read instead of refunding the whole payment (W403).
 * @see src/lib/refunds/issue.ts
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

interface FakeRefund { id: string; amount: number; currency: string; status: string; created: number; metadata: Record<string, string>; reason: null }

const mocks = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  refunds: [] as FakeRefund[],
  stripeKeys: new Map<string, FakeRefund>(),
  create: vi.fn(),
  client: vi.fn(),
  apiKeyId: 'key-1',
  transferRpc: vi.fn(),
}));

vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({ method: 'api_key', admin: { userId: 'admin-1' }, supabase: mocks.client(), apiKey: { id: mocks.apiKeyId } }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.client, createPlatformClient: mocks.client }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApiWithRequest: async () => ({ user: { id: 'admin-1' } }) }));
vi.mock('@/lib/rate-limiting', () => ({ takeRateLimitSlot: async () => ({ allowed: true, retryAfterSeconds: 0 }), RATE_LIMITS: { ADMIN_REFUND: { actionType: 'admin_refund', maxRequests: 10, windowMinutes: 60 }, PANEL_REFUND: { actionType: 'panel_refund', maxRequests: 50, windowMinutes: 60 } } }));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: async (fn: (ctx: unknown) => unknown) => fn({ user: { id: 'admin-1' }, dataClient: mocks.client() }) }));
vi.mock('@/lib/stripe/instance-marker', () => ({ stripeInstanceMetadata: async () => ({ sellf_instance: 'test' }) }));
vi.mock('@/lib/services/access-revocation', () => ({ revokeTransactionAccess: async () => ({ success: true, warnings: [] }) }));
vi.mock('@/lib/services/refund-webhook-payload', () => ({ emitRefundIssuedWebhook: vi.fn(), refundInitiatorMetadata: () => ({ refunded_by: 'admin-1' }) }));
vi.mock('@/lib/services/subscription-refund-cancel', () => ({ scheduleSubscriptionCancelAfterFullRefund: async () => ({ ok: true, canceled: false, reason: 'not_subscription_payment' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
// Stripe keeps the answer of an idempotency key: the same key gives the same refund.
vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: async () => ({
    refunds: {
      list: async () => ({ data: [...mocks.refunds] }),
      create: mocks.create.mockImplementation(async (params: { amount: number; metadata: Record<string, string> }, options?: { idempotencyKey?: string }) => {
        const known = options?.idempotencyKey ? mocks.stripeKeys.get(options.idempotencyKey) : undefined;
        // Stripe marks an answer it kept for the key with the Idempotent-Replayed header.
        if (known) return { ...known, lastResponse: { headers: { 'idempotent-replayed': 'true' }, requestId: 'req_replay', statusCode: 200 } };
        const refund: FakeRefund = { id: `re_${mocks.refunds.length + 1}`, amount: params.amount, currency: 'pln', status: 'succeeded', created: Math.floor(Date.now() / 1000), metadata: params.metadata, reason: null };
        mocks.refunds.push(refund);
        if (options?.idempotencyKey) mocks.stripeKeys.set(options.idempotencyKey, refund);
        return refund;
      }),
    },
  }),
}));

import { POST as refundV1 } from '@/app/api/v1/payments/[id]/refund/route';
import { POST as adminRefund } from '@/app/api/admin/payments/refund/route';
import { processRefund } from '@/lib/actions/payment';

const ID = '11111111-2222-4333-8444-555555555555';

function fakeDb() {
  const query = {
    filters: {} as Record<string, unknown>,
    update(values: Record<string, unknown>) { this.pending = values; return this; },
    pending: null as Record<string, unknown> | null,
    select() { return this; },
    insert: async () => ({ error: null }),
    in() { return this; },
    eq(column: string, value: unknown) { this.filters[column] = value; return this; },
    async maybeSingle() { return { data: { ...mocks.row }, error: null }; },
    async single() { return { data: { ...mocks.row }, error: null }; },
    then(resolve: (value: { data: unknown; error: null }) => void) {
      // Optimistic lock on refunded_amount, as the database applies it.
      const matches = this.pending && this.filters.refunded_amount === mocks.row.refunded_amount;
      if (matches) Object.assign(mocks.row, this.pending);
      this.pending = null; this.filters = {};
      resolve({ data: matches ? [{ id: ID }] : [], error: null });
    },
  };
  return { from: () => query, rpc: vi.fn(async (name: string, args: Record<string, unknown>) =>
    name === 'record_transfer_refund' ? { data: mocks.transferRpc(args), error: null } : { data: null, error: null }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.refunds.length = 0;
  mocks.stripeKeys.clear();
  mocks.row = { id: ID, status: 'completed', amount: 10000, refunded_amount: 0, currency: 'pln', payment_provider: 'stripe', stripe_payment_intent_id: 'pi_1', refund_id: null, user_id: 'buyer', product_id: 'prod', session_id: 'cs_1' };
  mocks.client.mockImplementation(fakeDb);
  mocks.apiKeyId = 'key-1';
});

const v1 = (body: object, key?: string) => refundV1(new NextRequest(`http://localhost/api/v1/payments/${ID}/refund`, {
  method: 'POST', body: JSON.stringify(body), headers: key ? { 'Idempotency-Key': key } : {},
}), { params: Promise.resolve({ id: ID }) });

describe('refund repeated after a client timeout', () => {
  it('API v1: the same Idempotency-Key returns the first refund', async () => {
    const first = await v1({ amount: 3000 }, 'order-77-refund');
    const second = await v1({ amount: 3000 }, 'order-77-refund');
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(mocks.refunds).toHaveLength(1);
    expect((await second.json()).data).toMatchObject({ refund: { id: 're_1', amount: 3000 }, idempotent_replay: true });
    expect(mocks.row.refunded_amount).toBe(3000);
  });

  it('API v1: the same Idempotency-Key with another amount is refused', async () => {
    await v1({ amount: 3000 }, 'order-77-refund');
    const other = await v1({ amount: 2000 }, 'order-77-refund');
    expect(other.status).toBe(409);
    expect(mocks.refunds).toHaveLength(1);
  });

  it('API v1: without a key, the identical request repeated within ten minutes returns the first refund', async () => {
    await v1({ amount: 3000 });
    const again = await v1({ amount: 3000 });
    expect(mocks.refunds).toHaveLength(1);
    expect((await again.json()).data.idempotent_replay).toBe(true);
  });

  it('API v1: without a key, the same request after ten minutes is a new refund', async () => {
    await v1({ amount: 3000 });
    mocks.refunds[0].created -= 11 * 60;
    await v1({ amount: 3000 });
    expect(mocks.refunds).toHaveLength(2);
    expect(mocks.row.refunded_amount).toBe(6000);
  });

  it('API v1: two requests in flight at the same time create one refund; the second replays it', async () => {
    const [a, b] = await Promise.all([v1({ amount: 3000 }), v1({ amount: 3000 })]);
    expect(mocks.refunds).toHaveLength(1);
    expect([a.status, b.status]).toEqual([200, 200]);
    const bodies = [(await a.json()).data, (await b.json()).data];
    expect(bodies.map(body => body.refund.id)).toEqual(['re_1', 're_1']);
    expect(bodies.filter(body => body.idempotent_replay === true)).toHaveLength(1);
    expect(mocks.row.refunded_amount).toBe(3000);
  });

  it('API v1: two requests with the same Idempotency-Key in flight at the same time: one refund, the second replays it', async () => {
    const [a, b] = await Promise.all([v1({ amount: 3000 }, 'order-77-refund'), v1({ amount: 3000 }, 'order-77-refund')]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(mocks.refunds).toHaveLength(1);
    expect(mocks.row.refunded_amount).toBe(3000);
  });

  it('API v1: a refund that failed does not hold back the next attempt', async () => {
    await v1({ amount: 3000 });
    mocks.refunds[0].status = 'failed';
    mocks.row.refund_id = 're_1';
    mocks.row.refunded_amount = 0;
    await v1({ amount: 3000 });
    expect(mocks.refunds).toHaveLength(2);
  });

  it('Stripe receives a stable idempotency key', async () => {
    await v1({ amount: 3000 }, 'order-77-refund');
    expect(mocks.create.mock.calls[0][1]).toEqual({ idempotencyKey: expect.stringMatching(/^sellf-refund-/) });
  });

  it('panel: a repeated submit of the same dialog returns the first refund', async () => {
    const first = await processRefund({ transactionId: ID, amount: 3000, idempotencyKey: 'dialog-1' });
    const second = await processRefund({ transactionId: ID, amount: 3000, idempotencyKey: 'dialog-1' });
    expect(first.success && second.success).toBe(true);
    expect(mocks.refunds).toHaveLength(1);
    expect(mocks.row.refunded_amount).toBe(3000);
  });

  it('admin route: the same Idempotency-Key returns the first refund', async () => {
    const call = () => adminRefund(new NextRequest('http://localhost/api/admin/payments/refund', {
      method: 'POST', body: JSON.stringify({ transactionId: ID, amount: 3000 }), headers: { 'Idempotency-Key': 'admin-k' },
    }));
    await call();
    await call();
    expect(mocks.refunds).toHaveLength(1);
  });

  it('API v1: two API keys sending the same Idempotency-Key get their own refunds', async () => {
    await v1({ amount: 3000 }, 'order-77-refund');
    mocks.apiKeyId = 'key-2';
    const other = await v1({ amount: 3000 }, 'order-77-refund');
    expect(other.status).toBe(200);
    expect((await other.json()).data.idempotent_replay).not.toBe(true);
    expect(mocks.refunds).toHaveLength(2);
  });

  it('API v1: a bank transfer refund repeated without an amount returns the first refund', async () => {
    // The first call refunded the whole rest; the repeat finds nothing left, but the key names that refund.
    Object.assign(mocks.row, { payment_provider: 'bank_transfer', stripe_payment_intent_id: null, session_id: null, status: 'refunded', refunded_amount: 10000 });
    const tags = new Map<string, string>();
    mocks.transferRpc.mockImplementation((args: { p_request_tag: string; p_amount?: number }) => {
      const replayed = tags.has(args.p_request_tag);
      tags.set(args.p_request_tag, 'tr-1');
      return { success: true, replayed, refundId: 'tr-1', amount: 10000, currency: 'PLN', status: 'refunded', totalRefunded: 10000, refundedAt: '2026-12-12T10:00:00Z' };
    });
    const first = await v1({ bank_transfer_sent: true }, 'transfer-77');
    const again = await v1({ bank_transfer_sent: true }, 'transfer-77');
    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    expect((await again.json()).data).toMatchObject({ refund: { id: 'tr-1', amount: 10000 }, idempotent_replay: true });
    expect(mocks.transferRpc).toHaveBeenCalledWith(expect.objectContaining({ p_amount: undefined }));
  });
});

describe('refund amount from the panel', () => {
  it.each([12.5, 0, -100, Number.NaN])('refuses %s with the code the panel translates, without calling Stripe', async amount => {
    const result = await processRefund({ transactionId: ID, amount });
    expect(result).toMatchObject({ success: false, errorCode: 'invalid_amount' });
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe('API v1 refund request body', () => {
  const raw = (body?: string) => refundV1(new NextRequest(`http://localhost/api/v1/payments/${ID}/refund`, {
    method: 'POST', ...(body !== undefined && { body }),
  }), { params: Promise.resolve({ id: ID }) });

  it.each(['1000', '{"amount": 100,}', '[]', '"x"', 'null'])('refuses body %s with 400 INVALID_INPUT and refunds nothing', async body => {
    const res = await raw(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('INVALID_INPUT');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.transferRpc).not.toHaveBeenCalled();
    expect(mocks.row.refunded_amount).toBe(0);
  });

  it.each([undefined, ''])('an empty body (%j) refunds the whole payment', async body => {
    const res = await raw(body);
    expect(res.status).toBe(200);
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ amount: 10000 });
  });

  it('reports the Stripe refund currency in ISO 4217 upper case, like webhooks and transfer refunds', async () => {
    const res = await v1({ amount: 3000 });
    expect((await res.json()).data.refund.currency).toBe('PLN');
  });
});
