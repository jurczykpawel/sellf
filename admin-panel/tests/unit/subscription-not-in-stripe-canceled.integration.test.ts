/**
 * A full refund ends the local subscription by itself (end_refunded_subscription). When Stripe no longer
 * has the subscription, no customer.subscription.deleted will ever arrive, so Sellf announces the end
 * itself: one subscription.canceled with subscription.reason "not_in_stripe"; a repeated refund or the
 * charge.refunded webhook does not send a second one. A subscription Stripe still has (or already
 * ended) is announced by Stripe's own deletion event instead.
 * REQUIRES: Supabase running locally.
 * @see src/lib/services/subscription-refund-cancel.ts
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Stripe from 'stripe';
import { createAdminClient } from '@/lib/supabase/admin';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { scheduleSubscriptionCancelAfterFullRefund } from '@/lib/services/subscription-refund-cancel';

const db = createAdminClient();
let product: string, buyer: string, subscription: string, tx: string, endpoint: string, stripeId: string;
const sent: Array<{ event: string; body: { data: Record<string, unknown> } }> = [];

beforeEach(async () => {
  product = randomUUID(); subscription = randomUUID(); tx = randomUUID(); stripeId = `sub_w425_${tx.slice(0, 8)}`; sent.length = 0;
  const email = `w425-gone-${tx}@example.com`;
  const user = await db.auth.admin.createUser({ email, email_confirm: true });
  expect(user.error).toBeNull(); buyer = user.data.user!.id;
  expect((await db.from('products').insert({ id: product, name: 'Gone plan', slug: `w425-gone-${tx}`, price: 10, currency: 'PLN' })).error).toBeNull();
  expect((await db.from('subscriptions').insert({ id: subscription, user_id: buyer, product_id: product, stripe_customer_id: 'cus_w425',
    stripe_subscription_id: stripeId, status: 'active', current_period_end: new Date(Date.now() + 30 * 86400_000).toISOString() })).error).toBeNull();
  expect((await db.from('payment_transactions').insert({ id: tx, product_id: product, user_id: buyer, customer_email: email,
    session_id: `pi_w425_${tx.slice(0, 8)}`, stripe_payment_intent_id: `pi_w425_${tx.slice(0, 8)}`, stripe_invoice_id: `in_w425_${tx.slice(0, 8)}`,
    amount: 1000, currency: 'PLN', status: 'completed', subscription_id: subscription })).error).toBeNull();
  // The full refund ends the local row (end_refunded_subscription).
  expect((await db.from('payment_transactions').update({ status: 'refunded', refunded_amount: 1000, refunded_at: new Date().toISOString() }).eq('id', tx)).error).toBeNull();
  const created = await db.from('webhook_endpoints').insert({ url: 'https://example.com/w425-canceled', secret: 'whsec_w425_fixture',
    events: ['subscription.canceled'], product_filter_mode: 'selected' }).select('id').single();
  expect(created.error).toBeNull(); endpoint = created.data!.id;
  expect((await db.from('webhook_endpoint_products').insert({ webhook_endpoint_id: endpoint, product_id: product })).error).toBeNull();
  vi.spyOn(WebhookDispatcher, 'dispatch').mockImplementation(async (_endpoint, event, body) => {
    sent.push({ event, body: body as { data: Record<string, unknown> } });
    return { ok: true, httpStatus: 200, responseBody: '', errorMessage: null, durationMs: 1 };
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.from('webhook_endpoints').delete().eq('id', endpoint);
  await db.from('payment_transactions').delete().eq('id', tx);
  await db.from('subscriptions').delete().eq('id', subscription);
  await db.from('products').delete().eq('id', product);
  await db.auth.admin.deleteUser(buyer);
});

const missing = () => Stripe.errors.StripeError.generate({
  type: 'invalid_request_error', code: 'resource_missing', param: 'id', statusCode: 404, message: `No such subscription: '${stripeId}'`,
} as never);
const cancel = (retrieve: () => Promise<unknown>) => scheduleSubscriptionCancelAfterFullRefund({
  supabase: db, stripe: { subscriptions: { retrieve, cancel: vi.fn() } } as never, transaction: { id: tx, subscription_id: subscription },
});

it('announces once that a refunded subscription Stripe no longer has was canceled', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(await cancel(async () => { throw missing(); })).toEqual({ ok: true, canceled: false, reason: 'not_in_stripe' });
  expect(await cancel(async () => { throw missing(); })).toEqual({ ok: true, canceled: false, reason: 'not_in_stripe' });
  expect(sent.map(delivery => delivery.event)).toEqual(['subscription.canceled']);
  const row = (await db.from('subscriptions').select('canceled_at').eq('id', subscription).single()).data!;
  expect(sent[0].body.data).toMatchObject({
    customer: { email: `w425-gone-${tx}@example.com`, userId: buyer },
    product: { id: product, name: 'Gone plan', currency: 'PLN' },
    subscription: { stripeSubscriptionId: stripeId, status: 'canceled', reason: 'not_in_stripe', cancelAtPeriodEnd: false,
      canceledAt: new Date(row.canceled_at!).toISOString(), endedAt: new Date(row.canceled_at!).toISOString(), endsAt: new Date(row.canceled_at!).toISOString() },
  });
});

it('leaves the announcement to Stripe when Stripe has already ended the subscription', async () => {
  expect(await cancel(async () => ({ id: stripeId, status: 'canceled' }))).toEqual({ ok: true, canceled: false, reason: 'already_ended' });
  expect(sent).toEqual([]);
});
