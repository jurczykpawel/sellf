/** One rule in the database decides what a subscription gives: when it opens access, what its end takes away. */
import { afterAll, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { handleChargeDispute } from '@/app/api/webhooks/stripe/dispute-handlers';
import { mapVerifiedPaymentToStatus, verifyPaymentIntent } from '@/lib/payment/verify-payment';
import { WebhookService } from '@/lib/services/webhook-service';
import { access, cleanup, confirm, dispute, grant, plan, refund, revoke, sellsLicenses, shop, sql, db, type Shop } from './shop';

vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
const intent = vi.hoisted(() => ({ current: null as Record<string, unknown> | null, sessions: [] as Record<string, unknown>[] }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({
  paymentIntents: { retrieve: async () => intent.current },
  checkout: { sessions: { list: async () => ({ data: intent.sessions }) } },
}) }));

afterAll(cleanup);

const running = async (s: Shop) => { const sub = plan(s); const invoice = await sub.bought(); return { sub, invoice }; };
const trial = async (s: Shop) => { const sub = plan(s); sub.state.status = 'trialing'; await sub.created(); return sub; };
const du = (invoice: string) => `du_${invoice}`;

describe('the end of a subscription keeps what the buyer has from elsewhere', () => {
  it('keeps the permanent access an administrator gave', async () => {
    const s = shop(); grant(s);
    const { sub } = await running(s);
    await sub.end();
    expect(access(s)).toBe('open');
  });

  it('keeps the later date an administrator gave when the paid period ends sooner', async () => {
    const s = shop(); grant(s, "now()+interval '60 days'");
    const { sub } = await running(s);
    await sub.cancelAtPeriodEnd();
    await sub.end();
    expect(access(s)).toBe('60');
  });

  it('keeps that date when the subscription ends unpaid', async () => {
    const s = shop(); grant(s, "now()+interval '60 days'");
    const { sub } = await running(s);
    sub.state.status = 'unpaid';
    await sub.updated();
    expect(access(s)).toBe('60');
  });

  it('removes the access as expired when an unpaid subscription was its only source', async () => {
    const s = shop();
    const { sub } = await running(s);
    sub.state.status = 'unpaid';
    await sub.updated();
    expect(access(s)).toBe('none');
    expect(sql(`SELECT event_type FROM public.business_events WHERE payload->'customer'->>'userId'='${s.buyer}'
      ORDER BY created_at DESC, id DESC LIMIT 1`)).toBe('access.revoked');
  });
});

describe('a subscription with returned or contested money opens nothing', () => {
  it('does not reopen access when a second subscription ends beside a disputed one', async () => {
    const s = shop();
    const { invoice } = await running(s);
    dispute(invoice, du(invoice));
    const second = await trial(s);
    await second.end();
    expect(['none', '0']).toContain(access(s));
  });

  it('does not move the access back to a disputed subscription on its next event', async () => {
    const s = shop();
    const first = await running(s);
    dispute(first.invoice, du(first.invoice), 'lost', true);
    const second = await trial(s);
    await first.sub.cancelAtPeriodEnd();
    await second.end();
    expect(['none', '0']).toContain(access(s));
  });

  it('gives a guest nothing on confirmation while disputed, and the access once the seller wins', async () => {
    const s = shop(false);
    const { invoice } = await running(s);
    dispute(invoice, du(invoice));
    confirm(s);
    expect(access(s)).toBe('none');
    dispute(invoice, du(invoice), 'won', true);
    expect(access(s)).toBe('open');
    // webhooks.md: a first opening is not a return, so access.granted announces it.
    expect(JSON.parse(sql(`SELECT payload->'dispute' FROM public.payment_disputes WHERE stripe_dispute_id='${du(invoice)}'`)))
      .toMatchObject({ accessRestored: false, restoredAccess: [] });
    expect(sql(`SELECT event_type FROM public.business_events WHERE payload->'customer'->>'userId'='${s.buyer}'
      AND event_type LIKE 'access.%'`)).toBe('access.granted');
  });

  it('leaves access revoked during a dispute revoked once the seller wins', async () => {
    const s = shop();
    const { invoice } = await running(s);
    dispute(invoice, du(invoice));
    revoke(s);
    dispute(invoice, du(invoice), 'won', true);
    expect(access(s)).toBe('none');
  });

  it('gives the access on confirmation after a partial refund', async () => {
    const s = shop(false);
    const { invoice } = await running(s);
    refund(invoice, 1000);
    confirm(s);
    expect(access(s)).toBe('open');
  });
});

describe('access taken away by hand stays away', () => {
  it('survives cancel, resume and a renewal of the running subscription', async () => {
    const s = shop();
    const { sub } = await running(s);
    revoke(s);
    await sub.cancelAtPeriodEnd();
    await sub.resume();
    await sub.paid();
    expect(access(s)).toBe('none');
  });

  it('returns with a new grant by hand, and a renewal leaves it so', async () => {
    const s = shop();
    const { sub } = await running(s);
    revoke(s);
    grant(s);
    await sub.paid();
    expect(access(s)).toBe('open');
    await sub.end();
    expect(access(s)).toBe('open');
  });

  it('does not come back through a paid period when a later order claims the purchases', async () => {
    const s = shop();
    const { sub } = await running(s);
    await sub.cancelAtPeriodEnd();
    await sub.end();
    revoke(s);
    sql(`SELECT public.claim_paid_subscription_access('${s.buyer}')`);
    expect(access(s)).toBe('none');
  });

  it('does not hold back a subscription bought afterwards', async () => {
    const s = shop();
    await running(s);
    revoke(s);
    await running(s);
    expect(access(s)).toBe('open');
  });
});

describe('an event that only ends a stored subscription always applies', () => {
  it('ends the access of a subscription moved to an individual price in Stripe', async () => {
    const s = shop();
    const { sub } = await running(s);
    sub.state.priceId = 'price_individual'; sub.state.amount = 1900;
    await sub.end();
    expect(access(s)).toBe('30');
  });

  it('removes it at once when that subscription ends unpaid', async () => {
    const s = shop();
    const { sub } = await running(s);
    sub.state.priceId = 'price_individual';
    sub.state.status = 'unpaid';
    await sub.updated();
    expect(access(s)).toBe('none');
  });

  it.each(['deleted', 'no-email'] as const)('ends access and licences when the Stripe customer is %s', async (gone) => {
    const s = shop();
    await sellsLicenses(s);
    const { sub } = await running(s);
    sub.state.customerGone = gone;
    sub.state.status = 'canceled';
    sub.state.endedAt = Math.floor(Date.now() / 1000) + 31 * 86_400;
    await sub.deleted();
    expect(access(s)).toBe('none');
    expect(sql(`SELECT count(*) FROM public.issued_licenses WHERE product_id='${s.product}' AND revoked_at IS NULL`)).toBe('0');
  });

  it('ends an unpaid subscription of a deleted Stripe customer', async () => {
    const s = shop();
    const { sub } = await running(s);
    sub.state.customerGone = 'deleted';
    sub.state.status = 'unpaid';
    await sub.updated();
    expect(access(s)).toBe('none');
  });

  it('still refuses to grant on that price', async () => {
    const s = shop();
    const { sub } = await running(s);
    sub.state.priceId = 'price_individual';
    await expect(sub.updated()).rejects.toThrow();
  });
});

describe('dispute statuses', () => {
  it.each(['prevented', 'appeal_needs_response', 'appeal_under_review'])('suspends access on %s', async (status) => {
    const s = shop();
    const { invoice } = await running(s);
    dispute(invoice, du(invoice), status, status === 'prevented');
    expect(access(s)).toBe('0');
  });
});

describe('a prevented dispute reported as not yet closed', () => {
  it('is stored as lost by the seller, suspends access and reports dispute.closed', async () => {
    const s = shop();
    const { invoice } = await running(s);
    const paymentIntent = `pi_${s.product.replaceAll('-', '')}`;
    sql(`UPDATE public.payment_transactions SET stripe_payment_intent_id='${paymentIntent}' WHERE stripe_invoice_id='${invoice}'`);
    const stripe = { charges: { retrieve: async () => ({ payment_intent: paymentIntent, amount_refunded: 0 }) } } as unknown as Stripe;
    const trigger = vi.spyOn(WebhookService, 'trigger');
    const handled = await handleChargeDispute({ id: du(invoice), charge: 'ch_1', status: 'prevented', amount: 4900, currency: 'pln',
      reason: 'fraudulent', created: Math.floor(Date.now() / 1000) } as unknown as Stripe.Dispute, db, stripe, false);
    expect(handled.processed, handled.message).toBe(true);
    expect(sql(`SELECT closed FROM public.payment_disputes WHERE stripe_dispute_id='${du(invoice)}'`)).toBe('t');
    expect(access(s)).toBe('0');
    expect(trigger.mock.calls.map(call => call[0])).toContain('dispute.closed');
    trigger.mockRestore();
  });
});

describe('a license after a dispute on a cancelled subscription', () => {
  const licenses = (s: Shop) => sql(`SELECT count(*) || ':' || count(*) FILTER (WHERE expires_at IS NULL OR expires_at > now()+interval '31 days')
    FROM public.issued_licenses WHERE product_id='${s.product}'`);

  it.each(['suspended before the cancellation', 'suspended after it'])('ends no later than the paid period (%s)', async (when) => {
    const s = shop();
    await sellsLicenses(s);
    const { sub, invoice } = await running(s);
    await sub.paid();
    const before = when === 'suspended before the cancellation';
    if (before) dispute(invoice, du(invoice), 'warning_needs_response');
    await sub.cancelAtPeriodEnd();
    await sub.end();
    if (!before) dispute(invoice, du(invoice), 'warning_needs_response');
    dispute(invoice, du(invoice), 'warning_closed', true);
    expect(licenses(s).split(':')[1]).toBe('0');
    expect(licenses(s).split(':')[0]).not.toBe('0');
  });
});

describe('the first payment of a subscription is booked from its invoice only', () => {
  it('shows a guest the success screen before the invoice arrives, without a one-time order', async () => {
    const s = shop(false);
    sql(`UPDATE public.products SET allow_custom_price=true, custom_price_min=5 WHERE id='${s.product}'`);
    intent.current = { id: `pi_${s.product.replaceAll('-', '')}`, status: 'succeeded', amount: 4900, currency: 'pln',
      created: Math.floor(Date.now() / 1000), receipt_email: s.email, metadata: { product_id: s.product, product_type: 'subscription' } };
    const result = await verifyPaymentIntent(intent.current.id as string, null);
    expect(sql(`SELECT count(*) FROM public.payment_transactions WHERE product_id='${s.product}'`)).toBe('0');
    expect(mapVerifiedPaymentToStatus(result).paymentStatus).toBe('magic_link_sent');
  });

  it('knows a subscription payment by its checkout session when the payment does not say so', async () => {
    const s = shop(false);
    sql(`UPDATE public.products SET allow_custom_price=true, custom_price_min=5 WHERE id='${s.product}'`);
    const key = s.product.replaceAll('-', '');
    intent.current = { id: `pi_${key}`, status: 'succeeded', amount: 4900, currency: 'pln',
      created: Math.floor(Date.now() / 1000), receipt_email: s.email, metadata: { product_id: s.product } };
    intent.sessions = [{ id: `cs_test_${key}`, mode: 'subscription', metadata: {} }];
    await verifyPaymentIntent(intent.current.id as string, null);
    intent.sessions = [];
    expect(sql(`SELECT count(*) FROM public.payment_transactions WHERE product_id='${s.product}'`)).toBe('0');
  });
});
