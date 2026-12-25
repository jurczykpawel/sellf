/** A subscription from the real checkout route, then as Stripe describes it to the real handlers. Only Stripe is a fake. */
import { account, cleanup as cleanupShop, db, fake, open, sql, subscriptionProduct } from '../subscription-terms/shop';
import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { vi } from 'vitest';
import { anonClient } from '../../helpers/shop-checkout';
import {
  handleInvoicePaid, handleInvoicePaymentFailed, handleSubscriptionCreated, handleSubscriptionDeleted, handleSubscriptionUpdated,
} from '@/app/api/webhooks/stripe/subscription-handlers';

export { db, fake, open, sql };

const signedIn: { user: { id: string; email: string } | null } = { user: null };
// The route is imported on the first checkout, so this replaces the anonymous client of the hold mocks.
vi.doMock('@/lib/supabase/server', () => ({ createClient: async () => {
  const client = anonClient();
  client.auth.getUser = async () => ({ data: { user: signedIn.user } }) as never;
  return client;
} }));

const emails: string[] = [];
const endpoints: string[] = [];
export const address = () => { const email = `unpaid-${randomUUID().slice(0, 12)}@example.com`; emails.push(email); return email; };

/** A product with its own receiver of every subscription event. */
export async function plan(values: Record<string, unknown> = {}) {
  const product = await subscriptionProduct(values);
  const endpoint = await db.from('webhook_endpoints').insert({ url: 'https://receiver.example/unpaid', secret: 'whsec_unpaid_fixture', product_filter_mode: 'selected',
    events: ['subscription.created', 'subscription.updated', 'subscription.canceled', 'invoice.payment_failed'] }).select('id').single();
  if (endpoint.error) throw endpoint.error;
  endpoints.push(endpoint.data.id);
  const linked = await db.from('webhook_endpoint_products').insert({ webhook_endpoint_id: endpoint.data.id, product_id: product.id });
  if (linked.error) throw linked.error;
  return { ...product, endpoint: endpoint.data.id as string };
}
export type Plan = Awaited<ReturnType<typeof plan>>;

export async function sent(product: Plan) {
  const { data, error } = await db.from('webhook_logs').select('event_type, payload').eq('endpoint_id', product.endpoint).order('created_at');
  if (error) throw error;
  return data.map(row => ({ event: row.event_type as string, status: (row.payload as any).data.subscription.status as string }));
}

export async function signedInAccount() {
  const email = address();
  return account(email);
}

/** Opens the checkout through the route. `amount` chooses "pay what you want". */
export async function checkout(product: Plan, { buyer, amount }: { buyer?: { id: string; email: string }; amount?: number } = {}) {
  const email = buyer?.email ?? address();
  signedIn.user = buyer ?? null;
  const opened = await open({ productId: product.id, email, ...(amount === undefined ? {} : { customAmount: amount }) });
  signedIn.user = null;
  if (opened.status !== 200) throw new Error(`checkout ${opened.status}: ${opened.body.error}`);
  const session = fake.sessions.at(-1)!.params;
  // Stripe makes a price of its own for a line described by `price_data`.
  const { price: stored, price_data: chosen } = session.line_items[0];
  const price = chosen ? { id: `price_dyn_${randomUUID().slice(0, 12)}`, ...chosen } : fake.prices.get(stored)!;
  return lifecycle(email, price, session.subscription_data.metadata, session.subscription_data.trial_period_days, chosen?.unit_amount);
}

function lifecycle(email: string, price: unknown, metadata: Record<string, string>, trialDays?: number, paidAmount = 2000) {
  const key = randomUUID().replaceAll('-', '').slice(0, 14);
  const now = Math.floor(Date.now() / 1000);
  const state = { status: 'incomplete' as string, trialEnd: trialDays ? now + trialDays * 86_400 : null, endedAt: null as number | null };
  let invoices: Stripe.Invoice[] = [];
  const snapshot = (status = state.status) => ({
    id: `sub_${key}`, customer: { id: `cus_${key}`, email }, status, cancel_at_period_end: false,
    canceled_at: state.endedAt, ended_at: state.endedAt, trial_start: state.trialEnd ? now : null, trial_end: state.trialEnd,
    metadata, latest_invoice: invoices[0]?.id ?? null,
    items: { data: [{ price, current_period_start: now, current_period_end: now + 2_592_000 }] },
  }) as unknown as Stripe.Subscription;
  const stripe = {
    subscriptions: { retrieve: async () => snapshot(), update: async () => snapshot() },
    invoices: { list: async () => ({ data: invoices }) },
    checkout: { sessions: { list: async () => ({ data: [] }) } },
    customers: { retrieve: async () => ({ id: `cus_${key}`, deleted: false, email }) },
    paymentIntents: { retrieve: async () => ({ metadata: {} }) },
  } as unknown as Stripe;
  const invoice = (id: string, extra: Record<string, unknown>) => ({
    id, customer: `cus_${key}`, customer_email: email, currency: 'pln', billing_reason: 'subscription_create',
    parent: { type: 'subscription_details', subscription_details: { subscription: `sub_${key}` } }, payments: { data: [] },
    lines: { data: [{ period: { start: now, end: now + 2_592_000 }, parent: { type: 'subscription_item_details', subscription_item_details: { subscription: `sub_${key}`, proration: false } } }] },
    ...extra,
  }) as unknown as Stripe.Invoice;

  return {
    email, state, id: `sub_${key}`, fieldsReference: metadata.sf_attr_ref,
    created: (status?: string) => handleSubscriptionCreated(snapshot(status), db, db, stripe),
    updated: (previous?: string, status?: string) => handleSubscriptionUpdated(snapshot(status), db, db, stripe,
      previous ? { status: previous as Stripe.Subscription.Status } : { latest_invoice: null }),
    deleted: () => { state.status = 'canceled'; state.endedAt = now; return handleSubscriptionDeleted(snapshot(), db, db, stripe); },
    failed: () => handleInvoicePaymentFailed(invoice(`in_fail_${key}`, { status: 'open', amount_due: 2000, attempt_count: 1 }), db, db, stripe),
    paid: () => {
      const bill = invoice(`in_${key}`, { status: 'paid', amount_paid: state.trialEnd ? 0 : paidAmount, status_transitions: { paid_at: now } });
      invoices = [bill];
      return handleInvoicePaid(bill, db, db, stripe);
    },
  };
}

export const accounts = (email: string) => Number(sql(`SELECT count(*) FROM auth.users WHERE email='${email}'`));
export const confirm = (email: string) => sql(`UPDATE auth.users SET email_confirmed_at=now() WHERE email='${email}' AND email_confirmed_at IS NULL`);
export const rows = async (id: string) => (await db.from('subscriptions').select('id').eq('stripe_subscription_id', id)).data!.length;

export async function cleanup() {
  if (endpoints.length) await db.from('webhook_endpoints').delete().in('id', endpoints);
  await cleanupShop();
  if (emails.length) sql(`DELETE FROM auth.users WHERE email IN ('${emails.join("','")}')`);
}
