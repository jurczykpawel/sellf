/** One Stripe event delivered twice gives the seller one notification; two events give two. */
import { afterAll, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import {
  handleInvoiceUpcoming, handleSubscriptionDeleted, handleSubscriptionTrialWillEnd, handleSubscriptionUpdated,
} from '@/app/api/webhooks/stripe/subscription-handlers';
import { cleanup, db, plan, shop, sql } from './shop';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
vi.mock('@/lib/services/webhook-dispatcher', async original => {
  const real = await original<typeof import('@/lib/services/webhook-dispatcher')>();
  vi.spyOn(real.WebhookDispatcher, 'dispatch').mockResolvedValue({ ok: true, httpStatus: 200 } as never);
  return real;
});

let endpoint = '';
afterAll(async () => {
  if (endpoint) sql(`DELETE FROM public.webhook_logs WHERE endpoint_id='${endpoint}'; DELETE FROM public.webhook_endpoints WHERE id='${endpoint}';`);
  cleanup();
});

const EVENTS = ['subscription.updated', 'subscription.canceled', 'subscription.trial_ending', 'subscription.renewal_upcoming'] as const;

it.each(EVENTS)('%s: once per Stripe event', async (event) => {
  endpoint ||= (await db.from('webhook_endpoints').insert({ url: 'https://example.com/redelivery', secret: 'test', events: [...EVENTS], is_active: true })
    .select('id').single().throwOnError()).data!.id;
  const s = shop();
  const sub = plan(s);
  await sub.bought();
  const snapshot = await sub.stripe.subscriptions.retrieve(sub.stripeId);
  if (event === 'subscription.canceled') Object.assign(snapshot, { status: 'canceled', ended_at: Math.floor(Date.now() / 1000) });
  if (event === 'subscription.trial_ending') Object.assign(snapshot, { status: 'trialing', trial_end: Math.floor(Date.now() / 1000) + 3 * 86400 });
  const invoice = { id: `upcoming_${sub.stripeId}`, customer: (snapshot.customer as Stripe.Customer).id, customer_email: s.email, amount_due: 4900, currency: 'pln',
    next_payment_attempt: Math.floor(Date.now() / 1000) + 3600, period_end: Math.floor(Date.now() / 1000) + 3600,
    parent: { type: 'subscription_details', subscription_details: { subscription: sub.stripeId } }, lines: { data: [] } } as unknown as Stripe.Invoice;
  const deliver = async (eventId: string) => {
    const result = event === 'subscription.updated' ? await handleSubscriptionUpdated(snapshot, db, db, sub.stripe, undefined, eventId)
      : event === 'subscription.canceled' ? await handleSubscriptionDeleted(snapshot, db, db, sub.stripe, eventId)
      : event === 'subscription.trial_ending' ? await handleSubscriptionTrialWillEnd(snapshot, db, db, sub.stripe, eventId)
      : await handleInvoiceUpcoming(invoice, db, db, sub.stripe, eventId);
    expect(result.processed, result.message).toBe(true);
  };
  const sent = () => sql(`SELECT count(*) FROM public.webhook_logs WHERE endpoint_id='${endpoint}' AND event_type='${event}'
    AND payload->'data'->'customer'->>'email'='${s.email}'`);
  await deliver(`evt_${sub.stripeId}_1`);
  await deliver(`evt_${sub.stripeId}_1`);
  expect(sent()).toBe('1');
  await deliver(`evt_${sub.stripeId}_2`);
  expect(sent()).toBe('2');
});
