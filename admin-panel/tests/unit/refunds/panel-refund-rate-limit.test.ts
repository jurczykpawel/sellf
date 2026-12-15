/**
 * Refunds made from the panel count against their own limit, 50 per hour per admin (owner decision
 * 15.12.2026); API v1 keeps 10 per hour. Only a refund that is made takes a slot: a replay, a 400 and a
 * 409 do not. The 51st refund is refused before Stripe is asked to refund anything, with the minutes to wait.
 *
 * The hourly counter is replaced by one that counts slots and honours the maxRequests it is given, so
 * the 50/51 boundary is checked against the configured limit without 50 Stripe test-mode refunds; the
 * database counter behind takeRateLimitSlot has its own tests.
 *
 * The admin refund route (`/api/admin/payments/refund`, an admin's session) is the panel too and counts the same way.
 *
 * @see src/lib/actions/payment.ts @see src/app/api/admin/payments/refund/route.ts @see src/lib/refunds/issue.ts @see src/lib/rate-limiting.ts
 */
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  refunds: [] as Array<{ id: string; amount: number; currency: string; status: string; created: number; metadata: Record<string, string>; reason: null }>,
  slots: new Map<string, number>(),
  slot: vi.fn(),
  create: vi.fn(),
  client: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.client, createPlatformClient: mocks.client }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), takeRateLimitSlot: mocks.slot }));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: async (fn: (ctx: unknown) => unknown) => fn({ user: { id: 'admin-1' }, dataClient: mocks.client() }) }));
vi.mock('@/lib/stripe/instance-marker', () => ({ stripeInstanceMetadata: async () => ({}) }));
vi.mock('@/lib/services/access-revocation', () => ({ revokeTransactionAccess: async () => ({ success: true, warnings: [] }) }));
vi.mock('@/lib/services/refund-webhook-payload', () => ({ emitRefundIssuedWebhook: vi.fn(), refundInitiatorMetadata: () => ({}) }));
vi.mock('@/lib/services/subscription-refund-cancel', () => ({ scheduleSubscriptionCancelAfterFullRefund: async () => ({ ok: true }) }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApiWithRequest: async () => ({ user: { id: 'admin-1' } }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: async () => ({ refunds: {
    list: async () => ({ data: [...mocks.refunds] }),
    create: mocks.create.mockImplementation(async (params: { amount: number; metadata: Record<string, string> }) => {
      const refund = { id: `re_${mocks.refunds.length + 1}`, amount: params.amount, currency: 'pln', status: 'succeeded', created: Math.floor(Date.now() / 1000), metadata: params.metadata, reason: null };
      mocks.refunds.push(refund);
      return refund;
    }),
  } }),
}));

import { NextRequest } from 'next/server';
import { processRefund } from '@/lib/actions/payment';
import { POST as routeRefund } from '@/app/api/admin/payments/refund/route';
import { RATE_LIMITS } from '@/lib/rate-limiting';

const ID = '11111111-2222-4333-8444-555555555555';
function fakeDb() {
  const query = {
    filters: {} as Record<string, unknown>, pending: null as Record<string, unknown> | null,
    update(values: Record<string, unknown>) { this.pending = values; return this; },
    select() { return this; }, in() { return this; }, gte() { return this; }, insert: async () => ({ error: null }),
    eq(column: string, value: unknown) { this.filters[column] = value; return this; },
    async maybeSingle() { return { data: { ...mocks.row }, error: null }; },
    then(resolve: (value: { data: unknown; error: null }) => void) {
      const matches = this.pending && this.filters.refunded_amount === mocks.row.refunded_amount;
      if (matches) Object.assign(mocks.row, this.pending);
      this.pending = null; this.filters = {};
      resolve({ data: matches ? [{ id: ID }] : [], error: null });
    },
  };
  return { from: () => query, rpc: vi.fn(async () => ({ data: null, error: null })) };
}
const refund = (key: string, amount = 100) => processRefund({ transactionId: ID, amount, idempotencyKey: key });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.refunds.length = 0;
  mocks.slots.clear();
  mocks.row = { id: ID, status: 'completed', amount: 100000, refunded_amount: 0, currency: 'pln', payment_provider: 'stripe', stripe_payment_intent_id: 'pi_1', refund_id: null, user_id: 'buyer', product_id: 'prod', session_id: 'cs_1' };
  mocks.client.mockImplementation(fakeDb);
  // An hourly counter per action and admin that refuses once maxRequests slots are taken.
  mocks.slot.mockImplementation(async (action: string, maxRequests: number, _window: number, adminId: string) => {
    const taken = (mocks.slots.get(`${action}:${adminId}`) ?? 0) + 1;
    mocks.slots.set(`${action}:${adminId}`, taken);
    return taken <= maxRequests ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: 1250 };
  });
});

it('the panel limit is 50 refunds per hour, separate from the API limit of 10', () => {
  expect(RATE_LIMITS.PANEL_REFUND).toEqual({ maxRequests: 50, windowMinutes: 60, actionType: 'panel_refund' });
  expect(RATE_LIMITS.ADMIN_REFUND.maxRequests).toBe(10);
});

it('makes 50 panel refunds in an hour and refuses the 51st without asking Stripe, with the minutes to wait', async () => {
  for (let n = 1; n <= 50; n++) expect((await refund(`panel-${n}`)).success, `refund ${n}`).toBe(true);
  const limited = await refund('panel-51');
  expect(limited).toMatchObject({ success: false, errorCode: 'rate_limited', retryAfterMinutes: 21 });
  expect(mocks.create).toHaveBeenCalledTimes(50);
  expect(mocks.slot).toHaveBeenLastCalledWith('panel_refund', 50, 60, 'admin-1');
});

it('a replay, a refused amount (400) and a reused key with another amount (409) take no slot', async () => {
  expect((await refund('panel-1')).success).toBe(true);
  for (let i = 0; i < 3; i++) {
    expect((await refund('panel-1')).success).toBe(true);
    expect(await refund(`too-much-${i}`, 10_000_000)).toMatchObject({ success: false, errorCode: 'exceeds_remaining' });
    expect(await refund('panel-1', 200)).toMatchObject({ success: false, errorCode: 'idempotency_conflict' });
  }
  expect(mocks.slot).toHaveBeenCalledTimes(1);
  expect(mocks.create).toHaveBeenCalledTimes(1);
});

it('the admin refund route counts the panel limit: 50 refunds, the 51st is 429 with Retry-After and no Stripe call', async () => {
  const viaRoute = (key: string) => routeRefund(new NextRequest('http://localhost/api/admin/payments/refund', {
    method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ transactionId: ID, amount: 100 }),
  }));
  for (let n = 1; n <= 50; n++) expect((await viaRoute(`route-${n}`)).status, `refund ${n}`).toBe(200);
  const limited = await viaRoute('route-51');
  expect(limited.status).toBe(429);
  expect(limited.headers.get('Retry-After')).toBe('1250');
  expect(await limited.json()).toEqual({ code: 'rate_limited', error: 'Rate limit exceeded. Maximum 50 refunds per hour.' });
  expect(mocks.create).toHaveBeenCalledTimes(50);
  expect(mocks.slot).toHaveBeenLastCalledWith('panel_refund', 50, 60, 'admin-1');
});
