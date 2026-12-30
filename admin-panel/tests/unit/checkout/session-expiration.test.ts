/** @see src/lib/stripe/checkout-expiration.ts */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expireBoundCheckoutSession, abandonPendingCheckoutSession } from '@/lib/stripe/checkout-expiration';
import { signCheckoutBinding } from '@/lib/security/checkout-binding';
import { buildWebhookParams } from '@/lib/stripe/webhook-registration';
import { RETRIABLE_EVENTS } from '@/app/api/webhooks/stripe/retriable-events';
import type Stripe from 'stripe';
import type { createAdminClient } from '@/lib/supabase/admin';

const savedSecret = process.env.CHECKOUT_BINDING_SECRET;
beforeEach(() => { process.env.CHECKOUT_BINDING_SECRET = 'checkout-expiration-test-secret'; });
afterEach(() => {
  if (savedSecret === undefined) delete process.env.CHECKOUT_BINDING_SECRET;
  else process.env.CHECKOUT_BINDING_SECRET = savedSecret;
});

function fixtures(status = 'open', rowStatus = 'pending', paymentStatus?: Stripe.PaymentIntent.Status) {
  const row = { session_id: 'cs_test_first', status: rowStatus };
  const update = vi.fn((values: { status: string }) => {
    const filters: Record<string, string> = {};
    const query = {
      eq: vi.fn((column: string, value: string) => { filters[column] = value; return query; }),
      then: (resolve: (value: { error: null }) => void) => {
        if (filters.session_id === row.session_id && filters.status === row.status) row.status = values.status;
        resolve({ error: null });
      },
    };
    return query;
  });
  const remove = vi.fn(() => ({eq:vi.fn(async()=>({error:null}))}));
  const from = vi.fn(() => ({ update, delete:remove }));
  const stripe = {
    checkout: { sessions: {
      retrieve: vi.fn(async () => ({ id: row.session_id, status, payment_intent: paymentStatus ? 'pi_test_first' : null, metadata: { product_id: 'product', user_id: '' } })),
      expire: vi.fn(async () => ({ id: row.session_id, status: 'expired' })),
    } },
    paymentIntents: { retrieve: vi.fn(async () => ({ id: 'pi_test_first', status: paymentStatus })) },
  };
  return { row, update, remove, from, db: { from } as unknown as ReturnType<typeof createAdminClient>, stripe: stripe as unknown as Stripe, sessions: stripe.checkout.sessions, intents: stripe.paymentIntents };
}
function input(token?: string) {
  return {
    clientSecret: 'cs_test_first_secret_value',
    bindingToken: token ?? signCheckoutBinding({ stripeObjectId: 'cs_test_first', userId: null, productId: 'product' }),
  };
}

describe('checkout expiration', () => {
  it.each(['processing', 'requires_capture', 'succeeded'] as const)('retains a session whose PaymentIntent is %s', async status => {
    const f = fixtures('open', 'pending', status);
    expect(await expireBoundCheckoutSession(f.stripe, f.db, input())).toEqual({ success: true, outcome: status === 'succeeded' ? 'paid' : 'pending' });
    expect(f.intents.retrieve).toHaveBeenCalledWith('pi_test_first');
    expect(f.sessions.expire).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
    expect(f.row.status).toBe('pending');
  });
  it.each(['requires_payment_method', 'requires_confirmation', 'canceled'] as const)('closes an unpaid session whose PaymentIntent is %s', async status => {
    const f = fixtures('open', 'pending', status);
    expect(await expireBoundCheckoutSession(f.stripe, f.db, input())).toEqual({ success: true, outcome: 'closed' });
    expect(f.intents.retrieve).toHaveBeenCalledWith('pi_test_first');
    expect(f.sessions.expire).toHaveBeenCalledWith('cs_test_first');
    expect(f.row.status).toBe('abandoned');
  });
  it('retires a missing Checkout Session without changing local records', async () => {
    const f = fixtures();
    f.sessions.retrieve.mockRejectedValueOnce(Object.assign(new Error('No such checkout.session'), { code: 'resource_missing', statusCode: 404 }));
    expect(await expireBoundCheckoutSession(f.stripe, f.db, input())).toEqual({ success: true, outcome: 'closed' });
    expect(f.from).not.toHaveBeenCalled();
    expect(f.sessions.expire).not.toHaveBeenCalled();
  });

  it('does not reconcile a session that went missing during expiration', async () => {
    const f = fixtures();
    f.sessions.expire.mockRejectedValueOnce(Object.assign(new Error('No such checkout.session'), { code: 'resource_missing', statusCode: 404 }));
    expect(await expireBoundCheckoutSession(f.stripe, f.db, input())).toEqual({ success: true, outcome: 'closed' });
    expect(f.from).not.toHaveBeenCalled();
  });

  it('keeps a session when only its payment is missing', async () => {
    const f = fixtures('open', 'pending', 'processing');
    f.intents.retrieve.mockRejectedValueOnce(Object.assign(new Error('No such payment_intent'), { code: 'resource_missing' }));
    expect(await expireBoundCheckoutSession(f.stripe, f.db, input())).toMatchObject({ success: false, status: 503 });
    expect(f.from).not.toHaveBeenCalled();
  });

  it('leaves a pending session intact when the PaymentIntent cannot be read', async () => {
    const f = fixtures('open', 'pending', 'processing');
    f.intents.retrieve.mockRejectedValueOnce(new Error('temporary'));
    expect((await expireBoundCheckoutSession(f.stripe, f.db, input())).success).toBe(false);
    expect(f.sessions.expire).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
  });
  it('expires a bound open session and abandons its pending transaction', async () => {
    const f = fixtures();
    expect(await expireBoundCheckoutSession(f.stripe, f.db, input())).toEqual({ success: true, outcome: 'closed' });
    expect(f.sessions.expire).toHaveBeenCalledWith('cs_test_first');
    expect(f.row.status).toBe('abandoned');
  });
  it('reconciles an already expired session without expiring it again', async () => {
    const f = fixtures('expired');
    await expireBoundCheckoutSession(f.stripe, f.db, input());
    expect(f.sessions.expire).not.toHaveBeenCalled();
    expect(f.row.status).toBe('abandoned');
  });
  it('leaves completed sessions and completed transactions intact', async () => {
    const f = fixtures('complete', 'completed');
    await expireBoundCheckoutSession(f.stripe, f.db, input());
    expect(f.sessions.expire).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
    expect(f.row.status).toBe('completed');
  });
  it('rejects a mismatched binding without modifying either system', async () => {
    const f = fixtures();
    expect((await expireBoundCheckoutSession(f.stripe, f.db, input('different'))).success).toBe(false);
    expect(f.sessions.expire).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
  });
  it('keeps completed rows when expiration arrives after completion and tolerates duplicate expiration', async () => {
    for (const status of ['pending', 'completed', 'refunded', 'abandoned']) {
      const f = fixtures('expired', status);
      await abandonPendingCheckoutSession(f.db, f.row.session_id);
      await abandonPendingCheckoutSession(f.db, f.row.session_id);
      expect(f.row.status).toBe(status === 'pending' ? 'abandoned' : status);
      expect(f.update.mock.results[0].value.eq).toHaveBeenCalledWith('status', 'pending');
    }
  });
  it('returns failure on database errors so reconciliation can be retried', async () => {
    const f = fixtures();
    const query = { eq: vi.fn().mockReturnThis(), then: (resolve: (value: object) => void) => resolve({ error: { message: 'unavailable' } }) };
    f.update.mockReturnValue(query as unknown as ReturnType<typeof f.update>);
    expect((await abandonPendingCheckoutSession(f.db, 'cs_test_first')).success).toBe(false);
  });
  it('returns failure when the database request rejects', async () => {
    const f = fixtures();
    f.from.mockImplementation(() => { throw new Error('temporary'); });
    await expect(abandonPendingCheckoutSession(f.db, 'cs_test_first')).resolves.toEqual({
      success: false, error: 'Unable to reconcile checkout session', status: 503,
    });
  });
  it('registers expiration events and retries failed expiration processing', () => {
    expect(buildWebhookParams('https://shop.example/api/webhooks/stripe').enabled_events).toContain('checkout.session.expired');
    expect(RETRIABLE_EVENTS.has('checkout.session.expired')).toBe(true);
  });
});

it('removes the private fields of an expired checkout and keeps paid fields',async()=>{
  const unpaid=fixtures('expired');
  expect((await expireBoundCheckoutSession(unpaid.stripe,unpaid.db,input())).success).toBe(true);
  expect(unpaid.from).toHaveBeenCalledWith('subscription_checkout_fields');
  expect(unpaid.remove).toHaveBeenCalledOnce();
  const paid=fixtures('complete','completed');
  await expireBoundCheckoutSession(paid.stripe,paid.db,input());
  expect(paid.remove).not.toHaveBeenCalled();
});
