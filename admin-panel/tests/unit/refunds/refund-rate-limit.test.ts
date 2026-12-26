/**
 * The refund limit (10 per hour per admin) counts refunds that are made, not requests: a replay, a
 * refused request (400) or a conflict (409) leaves the budget alone. A refused-by-limit answer says
 * when to try again (Retry-After).
 *
 * @see src/lib/refunds/issue.ts @see src/app/api/v1/payments/[id]/refund/route.ts
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  refunds: [] as Array<{ id: string; amount: number; currency: string; status: string; created: number; metadata: Record<string, string>; reason: null }>,
  slot: vi.fn(),
  client: vi.fn(),
  transferRefunds: [] as Array<{ id: string }>,
}));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({ method: 'api_key', admin: { userId: 'admin-1' }, supabase: mocks.client(), apiKey: { id: 'key-1' } }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.client, createPlatformClient: mocks.client }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), takeRateLimitSlot: mocks.slot }));
vi.mock('@/lib/stripe/instance-marker', () => ({ stripeInstanceMetadata: async () => ({}) }));
vi.mock('@/lib/services/access-revocation', () => ({ revokeTransactionAccess: async () => ({ success: true, warnings: [] }) }));
vi.mock('@/lib/services/refund-webhook-payload', () => ({ emitRefundIssuedWebhook: vi.fn(), refundInitiatorMetadata: () => ({}) }));
vi.mock('@/lib/services/subscription-refund-cancel', () => ({ scheduleSubscriptionCancelAfterFullRefund: async () => ({ ok: true }) }));
vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: async () => ({ refunds: {
    list: async () => ({ data: [...mocks.refunds] }),
    create: async (params: { amount: number; metadata: Record<string, string> }) => {
      const refund = { id: `re_${mocks.refunds.length + 1}`, amount: params.amount, currency: 'pln', status: 'succeeded', created: Math.floor(Date.now() / 1000), metadata: params.metadata, reason: null };
      mocks.refunds.push(refund);
      return refund;
    },
  } }),
}));

import { POST as refundV1 } from '@/app/api/v1/payments/[id]/refund/route';

const ID = '11111111-2222-4333-8444-555555555555';
function fakeDb() {
  const query = {
    filters: {} as Record<string, unknown>, pending: null as Record<string, unknown> | null,
    update(values: Record<string, unknown>) { this.pending = values; return this; },
    select() { return this; }, in() { return this; }, gte() { return this; }, insert: async () => ({ error: null }),
    async limit() { return { data: [...mocks.transferRefunds], error: null }; },
    eq(column: string, value: unknown) { this.filters[column] = value; return this; },
    async maybeSingle() { return { data: { ...mocks.row }, error: null }; },
    then(resolve: (value: { data: unknown; error: null }) => void) {
      const matches = this.pending && this.filters.refunded_amount === mocks.row.refunded_amount;
      if (matches) Object.assign(mocks.row, this.pending);
      this.pending = null; this.filters = {};
      resolve({ data: matches ? [{ id: ID }] : [], error: null });
    },
  };
  return { from: () => query, rpc: vi.fn(async (_name: string, args: { p_has_slot?: boolean }) => {
    const replayed = mocks.transferRefunds.length > 0;
    if (!replayed && !args.p_has_slot) return { data: { success: false, error: 'limit_required' }, error: null };
    mocks.transferRefunds.push({ id: 'tr-1' });
    return { data: { success: true, replayed, refundId: 'tr-1', amount: 3000, currency: 'PLN', status: 'partially_refunded', totalRefunded: 3000 }, error: null };
  }) };
}
const v1 = (body: object, key?: string) => refundV1(new NextRequest(`http://localhost/api/v1/payments/${ID}/refund`, {
  method: 'POST', body: JSON.stringify(body), headers: key ? { 'Idempotency-Key': key } : {},
}), { params: Promise.resolve({ id: ID }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.refunds.length = 0;
  mocks.transferRefunds.length = 0;
  mocks.row = { id: ID, status: 'completed', amount: 10000, refunded_amount: 0, currency: 'pln', payment_provider: 'stripe', stripe_payment_intent_id: 'pi_1', refund_id: null, user_id: 'buyer', product_id: 'prod', session_id: 'cs_1' };
  mocks.client.mockImplementation(fakeDb);
  mocks.slot.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
});

it('takes one slot for a refund and none for its replay', async () => {
  expect((await v1({ amount: 3000 }, 'order-1-refund')).status).toBe(200);
  expect((await v1({ amount: 3000 }, 'order-1-refund')).status).toBe(200);
  expect(mocks.slot).toHaveBeenCalledTimes(1);
});

it('takes no slot for a refused amount (400) or a reused key with another amount (409)', async () => {
  expect((await v1({ amount: 20000 })).status).toBe(400);
  await v1({ amount: 3000 }, 'order-1-refund');
  expect((await v1({ amount: 2000 }, 'order-1-refund')).status).toBe(409);
  expect(mocks.slot).toHaveBeenCalledTimes(1);
});

it('answers 429 with Retry-After and refunds nothing once the limit is reached', async () => {
  mocks.slot.mockResolvedValue({ allowed: false, retryAfterSeconds: 1234 });
  const response = await v1({ amount: 3000 });
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('1234');
  expect((await response.json()).error.code).toBe('RATE_LIMITED');
  expect(mocks.refunds).toHaveLength(0);
});

it('takes one slot for a recorded bank transfer refund and none for its repeat', async () => {
  mocks.row = { ...mocks.row, payment_provider: 'bank_transfer', stripe_payment_intent_id: null };
  expect((await v1({ amount: 3000, bank_transfer_sent: true }, 'order-2-refund')).status).toBe(200);
  const repeat = await v1({ amount: 3000, bank_transfer_sent: true }, 'order-2-refund');
  expect((await repeat.json()).data.idempotent_replay).toBe(true);
  expect(mocks.slot).toHaveBeenCalledTimes(1);
});
