/**
 * Stripe answers the refund operation turns into results: two requests with the same Idempotency-Key that
 * both start before either is recorded (the second replays the first refund, or is "in progress" while the
 * first is still running; money goes back once), and a payment Stripe already refunded.
 *
 * @see src/lib/refunds/issue.ts
 */
import { createHash } from 'node:crypto';
import Stripe from 'stripe';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stripe: { refunds: { list: vi.fn(), create: vi.fn() } },
  revoke: vi.fn(), emit: vi.fn(), cancel: vi.fn(),
  order: { id: 'tx-1', status: 'completed', amount: 1000, refunded_amount: 0, refund_id: null as string | null,
    stripe_payment_intent_id: 'pi_1', payment_provider: 'stripe', user_id: 'u-1', product_id: 'p-1', session_id: 'cs_1' },
  stored: { status: 'refunded', refunded_amount: 1000, refund_id: 're_1' as string | null },
}));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => mocks.stripe }));
vi.mock('@/lib/stripe/instance-marker', () => ({ stripeInstanceMetadata: async () => ({}) }));
vi.mock('@/lib/services/access-revocation', () => ({ revokeTransactionAccess: mocks.revoke }));
vi.mock('@/lib/services/refund-webhook-payload', () => ({ emitRefundIssuedWebhook: mocks.emit, refundInitiatorMetadata: () => ({}) }));
vi.mock('@/lib/services/subscription-refund-cancel', () => ({ scheduleSubscriptionCancelAfterFullRefund: mocks.cancel }));

import { issueRefund } from '@/lib/refunds/issue';

/** The order as the second request sees it: read before the first recorded, updated after. */
function db(recorded: { id: string }[] = []) {
  const read = { eq: () => read, maybeSingle: async () => ({ data: mocks.order, error: null }) };
  const reread = { eq: () => reread, maybeSingle: async () => ({ data: mocks.stored, error: null }) };
  const update = { eq: () => update, select: async () => ({ data: recorded, error: null }) };
  return { from: () => ({ select: (columns: string) => (columns === '*' ? read : reread), update: () => update }) } as never;
}
const request = (recorded: { id: string }[] = []) => issueRefund({
  db: db(recorded), transactionId: 'tx-1', source: 'api', adminId: 'admin', actor: { type: 'api_key', id: 'key-1' }, idempotencyKey: 'order-1001-refund',
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stripe.refunds.list.mockResolvedValue({ data: [] });
  mocks.revoke.mockResolvedValue({ success: true, warnings: [] });
  mocks.cancel.mockResolvedValue({ ok: true });
});

it('answers the second request with the refund the first one made and recorded, finishing its access and subscription', async () => {
  mocks.stripe.refunds.create.mockResolvedValue({ id: 're_1', amount: 1000, currency: 'pln', status: 'succeeded', reason: null,
    lastResponse: { headers: { 'idempotent-replayed': 'true' }, requestId: 'req_2', statusCode: 200 } });

  const result = await request();

  expect(result).toMatchObject({ ok: true, replayed: true, recorded: true, paymentStatus: 'refunded', totalRefunded: 1000,
    refund: { id: 're_1', amount: 1000, currency: 'PLN' } });
  expect(mocks.emit).not.toHaveBeenCalled();
  // A first request stopped after recording the refund is repaired by its repeat; both steps are idempotent.
  expect(mocks.revoke).toHaveBeenCalledTimes(1);
  expect(mocks.cancel).toHaveBeenCalledTimes(1);
});

it.each([
  ['refunded', 1],
  ['partially_refunded', 0],
])('a repeat of a recorded refund (order %s) ends the access the first request may not have ended', async (status, calls) => {
  const tag = createHash('sha256').update('key:api_key:key-1:order-1001-refund').digest('hex').slice(0, 40);
  const saved = { ...mocks.order };
  Object.assign(mocks.order, { status, refunded_amount: status === 'refunded' ? 1000 : 400, refund_id: 're_1' });
  try {
    mocks.stripe.refunds.list.mockResolvedValue({ data: [{ id: 're_1', amount: status === 'refunded' ? 1000 : 400, currency: 'pln',
      status: 'succeeded', reason: null, created: Math.floor(Date.now() / 1000), metadata: { sellf_request: tag } }] });
    const result = await request();
    expect(result).toMatchObject({ ok: true, replayed: true, accessRevocationFailed: false, subscriptionCancelFailed: false });
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.revoke).toHaveBeenCalledTimes(calls);
    expect(mocks.cancel).toHaveBeenCalledTimes(calls);
  } finally { Object.assign(mocks.order, saved); }
});

it('a refund that Stripe made stays a success when telling the receivers fails, and still ends the subscription', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.stripe.refunds.create.mockResolvedValue({ id: 're_1', amount: 1000, currency: 'pln', status: 'succeeded', reason: null });
  mocks.emit.mockRejectedValueOnce(new Error('Could not confirm refund notification'));

  const result = await request([{ id: 'tx-1' }]);

  expect(mocks.emit).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({ ok: true, replayed: false, recorded: true, paymentStatus: 'refunded', refund: { id: 're_1', amount: 1000 } });
  expect(mocks.cancel).toHaveBeenCalledTimes(1);
});

it('answers "in progress" while the first request with the key is still running in Stripe', async () => {
  mocks.stripe.refunds.create.mockRejectedValue(new Stripe.errors.StripeInvalidRequestError({
    type: 'invalid_request_error', code: 'idempotency_key_in_use', message: 'There is currently another in-progress request using this Idempotent Key',
  }));

  expect(await request()).toEqual({ ok: false, error: 'request_in_progress' });
});

it('reports a payment Stripe already refunded in full as already refunded, not as a provider failure', async () => {
  mocks.stripe.refunds.create.mockRejectedValue(new Stripe.errors.StripeInvalidRequestError({
    type: 'invalid_request_error', code: 'charge_already_refunded', message: 'Charge ch_1 has already been refunded.',
  }));

  expect(await request()).toEqual({ ok: false, error: 'not_refundable', status: 'refunded' });
});

describe('a repeat found among the Stripe refunds answers what that refund left, not the order read before it', () => {
  const tag = createHash('sha256').update('key:api_key:key-1:order-1001-refund').digest('hex').slice(0, 40);
  const now = Math.floor(Date.now() / 1000);
  const refund = (id: string, amount: number, extra: object = {}) => ({ id, amount, currency: 'pln', status: 'succeeded', reason: null, created: now, metadata: {}, ...extra });

  it('a request that read the order before the first refund was recorded answers that refund', async () => {
    // Stripe already has the refund; the order this request read still shows nothing refunded (W442 B3).
    mocks.stripe.refunds.list.mockResolvedValue({ data: [refund('re_1', 1000, { metadata: { sellf_request: tag } })] });

    const result = await request();

    expect(result).toMatchObject({ ok: true, replayed: true, paymentStatus: 'refunded', totalRefunded: 1000, refund: { id: 're_1' } });
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
    expect(mocks.revoke).toHaveBeenCalledTimes(1);
  });

  it('counts the refunds up to this one, without later ones and without failed ones', async () => {
    const saved = { ...mocks.order };
    Object.assign(mocks.order, { status: 'refunded', refunded_amount: 1000, refund_id: 're_3' });
    try {
      // Newest first: a later refund, this one, a failed one, an earlier one.
      mocks.stripe.refunds.list.mockResolvedValue({ data: [
        refund('re_3', 600), refund('re_2', 300, { metadata: { sellf_request: tag } }), refund('re_f', 500, { status: 'failed' }), refund('re_1', 100),
      ] });

      const result = await request();

      expect(result).toMatchObject({ ok: true, replayed: true, paymentStatus: 'partially_refunded', totalRefunded: 400, refund: { id: 're_2', amount: 300 } });
      // Not a full refund by this request: nothing to finish.
      expect(mocks.revoke).not.toHaveBeenCalled();
    } finally { Object.assign(mocks.order, saved); }
  });
});

describe('a refund that does not go through says whether Stripe may have it', () => {
  const approval = () => issueRefund({ db: db(), transactionId: 'tx-1', source: 'refund_request', refundRequestId: 'rr-1',
    adminId: 'admin', actor: { type: 'user', id: 'admin' } });

  it.each([
    ['the earlier refunds cannot be read', () => mocks.stripe.refunds.list.mockRejectedValue(new Error('network'))],
    ['Stripe refuses the refund', () => mocks.stripe.refunds.create.mockRejectedValue(
      new Stripe.errors.StripeInvalidRequestError({ type: 'invalid_request_error', message: 'no' }))],
  ])('%s: nothing was refunded', async (_, arrange) => {
    arrange();
    expect(await approval()).toEqual({ ok: false, error: 'provider_failed' });
  });

  it.each([
    ['the connection breaks', new Stripe.errors.StripeConnectionError({ type: 'api_error', message: 'socket hang up' })],
    ['Stripe fails while answering', new Stripe.errors.StripeAPIError({ type: 'api_error', message: 'oops' })],
  ])('%s: the outcome is unknown', async (_, error) => {
    mocks.stripe.refunds.create.mockRejectedValue(error);
    expect(await approval()).toEqual({ ok: false, error: 'outcome_unknown' });
  });
});
