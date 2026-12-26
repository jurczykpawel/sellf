/** Fixtures for the subscription terms: real routes, real handlers and database; only Stripe, the session and headers are fakes. */
import '../holds/mocks';
import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { NextRequest } from 'next/server';
import { db, network, openCheckout, sessions, stripe as shared, visitor } from '../../helpers/shop-checkout';
import { cleanup as cleanupAccess, sql } from '../subscription-access/shop';
import { handleSubscriptionCreated, handleSubscriptionUpdated } from '@/app/api/webhooks/stripe/subscription-handlers';

export { db, openCheckout, sql };

type Price = Stripe.Price & { id: string };
export const fake = {
  prices: new Map<string, Price>(),
  sessions: [] as Array<Record<string, any>>,
  created: [] as Array<Record<string, any>>,
  cancelled: [] as string[],
  subscriptionUpdates: [] as Array<Record<string, any>>,
  noClientSecret: false,
  retrieveError: null as Error | null,
};
// The hold tests' mocks already hand this object to the routes; it gains the subscription calls here.
export const stripe = Object.assign(shared, {
  prices: {
    create: async (params: Record<string, any>) => {
      const price = { ...params, id: `price_${randomUUID().replaceAll('-', '')}`, active: true, product: 'prod_own' } as unknown as Price;
      fake.prices.set(price.id, price);
      return price;
    },
    retrieve: async (id: string) => {
      if (fake.retrieveError) throw fake.retrieveError;
      const price = fake.prices.get(id);
      if (!price) throw Object.assign(new Error('No such price'), { code: 'resource_missing', statusCode: 404 });
      return price;
    },
    update: async (id: string, params: Record<string, unknown>) => Object.assign(fake.prices.get(id) ?? {}, params),
  },
  customers: {
    create: async () => ({ id: `cus_${randomUUID().slice(0, 12)}` }),
    retrieve: async (id: string) => ({ id, deleted: false, metadata: {} }),
    search: async () => ({ data: [] }),
  },
  products: { create: async () => ({ id: `prod_${randomUUID().slice(0, 12)}` }), retrieve: async (id: string) => ({ id, active: true }) },
  checkout: { sessions: {
    create: async (params: Record<string, any>) => {
      const id = `cs_test_${randomUUID().replaceAll('-', '')}`;
      const session = { id, client_secret: `${id}_secret_x`, status: 'open', mode: 'subscription', ui_mode: params.ui_mode, locale: params.locale, metadata: params.metadata,
        expires_at: params.expires_at, livemode: false, payment_intent: null, customer: null, amount_subtotal: 4900 };
      fake.sessions.push({ ...session, params });
      sessions.set(id, session);
      return session;
    },
    retrieve: async (id: string) => sessions.get(id),
    update: async () => ({}),
    expire: async () => ({}),
  } },
  subscriptions: {
    create: async (params: Record<string, any>) => {
      const id = `sub_${randomUUID().slice(0, 12)}`;
      fake.created.push(params);
      return { id, latest_invoice: { id: 'in_1', confirmation_secret: fake.noClientSecret ? null : { client_secret: `pi_${id.slice(4)}_secret_x` } } };
    },
    update: async (id: string, params: Record<string, unknown>) => { fake.subscriptionUpdates.push({ id, ...params }); return { id }; },
    cancel: async (id: string) => { fake.cancelled.push(id); return { id }; },
  },
  paymentIntents: { update: async () => ({}), retrieve: async () => ({ metadata: {} }) },
}) as unknown as Stripe;

export async function open(body: Record<string, unknown>) {
  visitor.ip = network();
  return openCheckout(body);
}

export const sessionTrial = () => fake.sessions.at(-1)!.params.subscription_data.trial_period_days as number | undefined;

const products: string[] = [];
const users: string[] = [];

export async function subscriptionProduct(values: Record<string, unknown> = {}) {
  const key = randomUUID().slice(0, 8);
  const { data, error } = await db.from('products').insert({
    name: 'Terms plan', slug: `terms-${key}`, price: 49, currency: 'PLN', is_active: true, vat_exempt: true,
    product_type: 'subscription', billing_interval: 'month', billing_interval_count: 1, recurring_price: 49, ...values,
  }).select().single();
  if (error) throw error;
  products.push(data.id);
  return data;
}

export async function account(email = `terms-${randomUUID().slice(0, 8)}@example.com`) {
  const { data, error } = await db.auth.admin.createUser({ email, password: 'Terms-password-1', email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  return { id: data.user.id, email };
}

/** An earlier subscription of this product, as the webhooks would have stored it. */
export async function earlier(productId: string, values: Record<string, unknown>) {
  const { error } = await db.from('subscriptions').insert({
    product_id: productId, stripe_customer_id: `cus_${randomUUID().slice(0, 12)}`, stripe_subscription_id: `sub_${randomUUID().slice(0, 12)}`,
    status: 'canceled', trial_end: new Date().toISOString(), product_summary: {}, ...values,
  });
  if (error) throw error;
}

/** The first Stripe event of a subscription on `price`, delivered to the real handler. */
export async function firstEvent(productId: string, price: Price | Record<string, unknown>, email: string, status = 'active') {
  const id = `sub_${randomUUID().slice(0, 12)}`;
  const snapshot = {
    id, customer: { id: `cus_${id.slice(4)}`, email }, status, cancel_at_period_end: false, canceled_at: null, ended_at: null, trial_end: null,
    metadata: { product_id: productId }, latest_invoice: null,
    items: { data: [{ price, current_period_start: Math.floor(Date.now() / 1000), current_period_end: Math.floor(Date.now() / 1000) + 2_592_000 }] },
  } as unknown as Stripe.Subscription;
  const result = await handleSubscriptionCreated(snapshot, db, db, stripe);
  return { ...result, id };
}
export const updateEvent = (snapshot: Stripe.Subscription) => handleSubscriptionUpdated(snapshot, db, db, stripe);
export const hasAccess = (email: string, productId: string) => sql(`SELECT count(*) FROM public.user_product_access a
  JOIN auth.users u ON u.id=a.user_id WHERE u.email='${email}' AND a.product_id='${productId}'
  AND (a.access_expires_at IS NULL OR a.access_expires_at > now())`) === '1';

export function request(path: string, body: unknown = {}) {
  return new NextRequest(`${process.env.SITE_URL}${path}`, { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', origin: process.env.SITE_URL!, 'x-requested-with': 'XMLHttpRequest' } });
}

export async function cleanup() {
  cleanupAccess();
  if (products.length) {
    const list = `('${products.join("','")}')`;
    sql(`DELETE FROM public.user_product_access WHERE product_id IN ${list};
      DELETE FROM public.payment_transactions WHERE product_id IN ${list};
      DELETE FROM public.subscriptions WHERE product_id IN ${list};
      DELETE FROM public.products WHERE id IN ${list};`);
  }
  for (const id of users) await db.auth.admin.deleteUser(id);
}
