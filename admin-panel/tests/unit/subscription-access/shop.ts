/** Fixtures for the subscription access rules: a real database, the real webhook handlers, Stripe as a fake. */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';
import {
  handleInvoicePaid, handleInvoicePaymentFailed, handleSubscriptionCreated, handleSubscriptionDeleted, handleSubscriptionUpdated,
} from '@/app/api/webhooks/stripe/subscription-handlers';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const URL_ = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
export const db = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const made = { users: [] as string[], products: [] as string[] };
const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);

export function sql(body: string): string {
  return execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'], {
    input: `SET request.jwt.claims='{"role":"service_role"}';\n${body}`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

export interface Shop { buyer: string; admin: string; product: string; email: string }

export function shop(confirmed = true): Shop {
  const key = randomUUID().slice(0, 8);
  const ids = { buyer: randomUUID(), admin: randomUUID(), product: randomUUID(), email: `p4a-${key}@example.com` };
  made.users.push(ids.buyer, ids.admin);
  made.products.push(ids.product);
  // Columns the Auth API needs to find an account.
  const account = (id: string, email: string, confirmedAt: string) => `('00000000-0000-0000-0000-000000000000','${id}','authenticated','authenticated',
      '${email}',${confirmedAt},'','','','','{}','{}',now(),now())`;
  sql(`INSERT INTO auth.users(instance_id,id,aud,role,email,email_confirmed_at,confirmation_token,recovery_token,email_change_token_new,email_change,
      raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
      ${account(ids.buyer, ids.email, confirmed ? 'now()' : 'NULL')},${account(ids.admin, `p4a-admin-${key}@example.com`, 'now()')};
    INSERT INTO public.admin_users(user_id) VALUES('${ids.admin}');
    INSERT INTO public.products(id,name,slug,price,currency,product_type,billing_interval,billing_interval_count,recurring_price)
      VALUES('${ids.product}','Plan','p4a-${key}',0,'PLN','subscription','month',1,49);`);
  return ids;
}

/** Each paid period of this product also issues a license key, signed with the seller's own key. */
export async function sellsLicenses(s: Shop) {
  await storeSellerKey(db, { sellerId: s.admin, ...generateSellerKeypair(), custody: 'managed' });
  sql(`UPDATE public.products SET issue_license_on_purchase=true, seller_id='${s.admin}' WHERE id='${s.product}'`);
}

export function cleanup() {
  if (!made.users.length) return;
  const users = `('${made.users.join("','")}')`;
  const products = `('${made.products.join("','")}')`;
  sql(`DELETE FROM public.payment_disputes WHERE transaction_id IN (SELECT id FROM public.payment_transactions WHERE product_id IN ${products});
    DELETE FROM public.issued_licenses WHERE product_id IN ${products};
    DELETE FROM public.user_product_access WHERE user_id IN ${users};
    DELETE FROM public.payment_transactions WHERE product_id IN ${products};
    DELETE FROM public.subscriptions WHERE product_id IN ${products};
    DELETE FROM public.products WHERE id IN ${products};
    DELETE FROM public.admin_users WHERE user_id IN ${users};
    DELETE FROM auth.users WHERE id IN ${users};`);
}

/** One Stripe subscription of the shop's buyer, as Stripe would describe it at any later moment. */
export function plan(s: Shop) {
  const key = randomUUID().replaceAll('-', '').slice(0, 12);
  const state: Record<string, unknown> & { status: string; amount: number; priceId: string; paidUntil: number | null; customerGone?: 'deleted' | 'no-email' } = {
    status: 'active', amount: 4900, priceId: `price_${key}`, cancel: false, endedAt: null, paidUntil: null, periodEnd: now() + 30 * DAY,
  };
  let invoices: Stripe.Invoice[] = [];
  const snapshot = () => ({
    id: `sub_${key}`, customer: state.customerGone ? `cus_${key}` : { id: `cus_${key}`, email: s.email }, status: state.status,
    cancel_at_period_end: state.cancel, canceled_at: state.endedAt, ended_at: state.endedAt, trial_end: null,
    metadata: { product_id: s.product }, latest_invoice: invoices[0]?.id ?? null,
    items: { data: [{ price: { id: state.priceId, unit_amount: state.amount, currency: 'pln', recurring: { interval: 'month', interval_count: 1 } },
      current_period_start: now(), current_period_end: state.periodEnd }] },
  }) as unknown as Stripe.Subscription;
  const stripe = {
    subscriptions: { retrieve: async () => snapshot(), update: async () => snapshot() },
    invoices: { list: async () => ({ data: invoices }) },
    checkout: { sessions: { list: async () => ({ data: [] }) } },
    customers: { retrieve: async () => state.customerGone === 'deleted' ? { deleted: true }
      : { deleted: false, email: state.customerGone ? null : s.email } },
    paymentIntents: { retrieve: async () => ({ metadata: {} }) },
  } as unknown as Stripe;
  const ok = async (result: Promise<{ processed: boolean; message: string }>) => {
    const done = await result;
    if (!done.processed) throw new Error(done.message);
  };
  const api = {
    state, stripe, stripeId: `sub_${key}`,
    /** Stripe could not take the renewal: the subscription is past_due in a period nobody paid for. */
    async failed(attempt = 1, status = 'past_due', id = `in_failed_${key}`) {
      state.status = status;
      await ok(handleInvoicePaymentFailed({
        id, customer: `cus_${key}`, customer_email: s.email, amount_due: state.amount, currency: 'pln', attempt_count: attempt,
        parent: { type: 'subscription_details', subscription_details: { subscription: `sub_${key}` } }, lines: { data: [] },
      } as unknown as Stripe.Invoice, db, db, stripe));
    },
    rowId: () => sql(`SELECT id FROM public.subscriptions WHERE stripe_subscription_id='sub_${key}'`),
    created: () => ok(handleSubscriptionCreated(snapshot(), db, db, stripe)),
    updated: () => ok(handleSubscriptionUpdated(snapshot(), db, db, stripe)),
    deleted: () => ok(handleSubscriptionDeleted(snapshot(), db, db, stripe)),
    /** A paid invoice for a period of `days` from now; returns its id. */
    async paid(days = 30) {
      const id = `in_${randomUUID().replaceAll('-', '')}`;
      state.periodEnd = now() + days * DAY;
      const invoice = {
        id, customer: `cus_${key}`, customer_email: s.email, amount_paid: state.amount, currency: 'pln', status: 'paid',
        billing_reason: 'subscription_cycle', status_transitions: { paid_at: now() },
        parent: { type: 'subscription_details', subscription_details: { subscription: `sub_${key}` } },
        lines: { data: [{ period: { start: (state.periodEnd as number) - 30 * DAY, end: state.periodEnd },
          parent: { type: 'subscription_item_details', subscription_item_details: { subscription: `sub_${key}`, proration: false } } }] },
        payments: { data: [] },
      } as unknown as Stripe.Invoice;
      invoices = [invoice, ...invoices];
      await ok(handleInvoicePaid(invoice, db, db, stripe));
      return id;
    },
    /** Purchase: the subscription starts and its first invoice is paid. */
    async bought() { await api.created(); return api.paid(); },
    async cancelAtPeriodEnd() { state.cancel = true; await api.updated(); },
    async resume() { state.cancel = false; await api.updated(); },
    /** Stripe ends it now; without a paid period nothing is left of it. */
    async end() { state.status = 'canceled'; state.endedAt = now(); await api.deleted(); },
  };
  return api;
}

/** 'none', 'open', or whole days until the access ends (0 = over). */
export const access = (s: Shop) => sql(`SELECT coalesce((SELECT CASE WHEN access_expires_at IS NULL THEN 'open' ELSE greatest(0, round(extract(epoch FROM access_expires_at - now()) / 86400))::text END
  FROM public.user_product_access WHERE user_id='${s.buyer}' AND product_id='${s.product}'), 'none')`);

export function dispute(invoiceId: string, disputeId: string, status = 'needs_response', closed = false) {
  return sql(`SELECT public.apply_payment_dispute((SELECT id FROM public.payment_transactions WHERE stripe_invoice_id='${invoiceId}'),
    '${disputeId}','${status}',${closed},'fraudulent',4900,'pln',now())`);
}

export const refund = (invoiceId: string, amount: number) => sql(`UPDATE public.payment_transactions
  SET refunded_amount=${amount}, status=CASE WHEN ${amount}>=amount THEN 'refunded' ELSE 'partially_refunded' END
  WHERE stripe_invoice_id='${invoiceId}'`);

const actor = (s: Shop) => `'{"type":"user","id":"${s.admin}"}'::jsonb`;
export const grant = (s: Shop, until: string | null = null) => sql(`SELECT count(*) FROM public.mutate_access('grant','${s.buyer}','${s.product}',NULL,
  ${until ? `jsonb_build_object('access_expires_at',${until})` : `'{}'::jsonb`},${actor(s)})`);
export const revoke = (s: Shop) => sql(`SELECT count(*) FROM public.mutate_access('revoke','${s.buyer}','${s.product}',NULL,'{}'::jsonb,${actor(s)})`);

export const confirm = (s: Shop) => sql(`UPDATE auth.users SET email_confirmed_at=now() WHERE id='${s.buyer}'`);
