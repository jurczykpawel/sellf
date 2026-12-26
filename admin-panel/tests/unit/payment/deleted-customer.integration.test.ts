import { execFileSync } from 'node:child_process';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST } from '@/app/api/webhooks/stripe/route';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';

const stripe = vi.hoisted(() => ({
  checkout: { sessions: { list: async () => ({ data: [] }) } },
  customers: { retrieve: async (id: string) => ({ id, deleted: true }) },
  subscriptions: { retrieve: vi.fn(), update: vi.fn() },
  invoices: { list: vi.fn() },
}));
vi.mock('@/lib/stripe/server', () => ({ verifyWebhookSignature: JSON.parse, getStripeServer: async () => stripe }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'stripe-signature': 't=1,v1=test' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_cache: (fn: unknown) => fn }));

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const event = (type: string, object: object) => {
  const body = JSON.stringify({
    type,
    id: 'evt_' + crypto.randomUUID(),
    created: Math.floor(Date.now() / 1000),
    data: { object },
  });
  return async () => {
    const response = await POST(new NextRequest('http://localhost/api/webhooks/stripe', { method: 'POST', body }));
    expect(response.status, await response.text()).toBe(200);
  };
};

it.each(['deleted', 'unpaid', 'canceled', 'ordinary', 'no-email'])('applies subscription end and replay (%s)', async (kind) => {
  const id = crypto.randomUUID(),
    email = id + '@example.test',
    customer = 'cus_' + id;
  const start = Math.floor(Date.now() / 1000),
    end = start + 86400;
  const sub = {
    id: 'sub_' + id,
    customer,
    status: 'active',
    cancel_at_period_end: false,
    metadata: { product_id: id, sellf_instance: await getStripeInstanceId() },
    latest_invoice: 'in_' + id.replaceAll('-', ''),
    items: {
      data: [
        {
          current_period_start: start,
          current_period_end: end,
          price: {
            id: 'price_' + id,
            unit_amount: 4900,
            currency: 'pln',
            recurring: { interval: 'month', interval_count: 1 },
          },
        },
      ],
    },
  };
  const invoice = {
    id: sub.latest_invoice,
    customer,
    customer_email: email,
    amount_paid: 4900,
    amount_due: 4900,
    currency: 'pln',
    billing_reason: 'subscription_create',
    status_transitions: { paid_at: start },
    parent: { subscription_details: { subscription: sub.id } },
    payments: { data: [] },
    lines: {
      data: [
        {
          parent: { type: 'subscription_item_details', subscription_item_details: { subscription: sub.id } },
          period: { start, end },
        },
      ],
    },
  };
  stripe.subscriptions.retrieve.mockResolvedValue(sub);
  stripe.invoices.list.mockResolvedValue({ data: [invoice] });
  const deletion = kind === 'deleted' || kind === 'ordinary' || kind === 'no-email';
  const status = deletion ? 'canceled' : kind;
  const type = deletion ? 'customer.subscription.deleted' : 'customer.subscription.updated';
  const ended = { ...sub, status, ended_at: start, canceled_at: start };
  const read = () =>
    db.from('subscriptions').select('*').eq('stripe_subscription_id', sub.id).maybeSingle().throwOnError();
  const access = () => db.from('user_product_access').select('*').eq('product_id', id).maybeSingle().throwOnError();
  const user = await db.auth.admin.createUser({ email, email_confirm: true });
  const buyer = user.data.user!.id;
  try {
    await db
      .from('products')
      .insert({
        id,
        name: 'Monthly',
        slug: id,
        price: 0,
        currency: 'PLN',
        product_type: 'subscription',
        billing_interval: 'month',
        billing_interval_count: 1,
        recurring_price: 49,
      })
      .throwOnError();
    const notification = deletion ? 'subscription.canceled' : 'subscription.updated';
    await db
      .from('webhook_endpoints')
      .insert({
        id,
        url: 'https://localhost/receive',
        secret: 'whsec_test',
        events: [notification],
        product_filter_mode: 'selected',
      })
      .throwOnError();
    await db.from('webhook_endpoint_products').insert({ webhook_endpoint_id: id, product_id: id }).throwOnError();
    await event(type, ended)();
    expect((await read()).data).toBeNull();
    await event('invoice.paid', invoice)();
    expect((await read()).data).toMatchObject({ status: 'active', user_id: buyer });
    expect((await access()).data).toBeTruthy();
    await db
      .from('issued_licenses')
      .insert({
        seller_id: buyer,
        original_seller_id: buyer,
        product_id: id,
        email,
        order_id: invoice.id,
        kid: id,
        license_key: 'test-' + id,
      })
      .throwOnError();
    if (kind === 'no-email') {
      execFileSync('docker', ['exec', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1',
        '-c', `UPDATE auth.users SET email=NULL WHERE id='${buyer}'`]);
      expect((await db.auth.admin.getUserById(buyer)).data.user!.email).toBeFalsy();
      ended.ended_at = end;
    }
    stripe.subscriptions.retrieve.mockResolvedValue(ended);
    const deliver = event(type, kind === 'ordinary' ? { ...ended, customer: { id: customer, email } } : ended);
    for (let attempt = 0; attempt < 2; attempt++) {
      await deliver();
      expect((await read()).data?.status).toBe(status);
      const license = (await db.from('issued_licenses').select('*').eq('order_id', invoice.id).single().throwOnError())
        .data;
      if (status === 'unpaid' || kind === 'no-email') {
        expect((await access()).data).toBeNull();
        expect(license.revocation_reason).toBe(kind === 'no-email' ? 'subscription_cancelled' : 'expired');
      } else {
        expect(Date.parse((await read()).data!.paid_access_expires_at)).toBe(end * 1000);
        expect(Date.parse((await access()).data!.access_expires_at)).toBe(end * 1000);
        expect(Date.parse(license.expires_at)).toBe(end * 1000);
      }
    }
    const logs = await db.from('webhook_logs').select('payload').eq('endpoint_id', id).throwOnError();
    // The replay carries the same Stripe event id, so the seller is notified once.
    expect(logs.data).toHaveLength(1);
    for (const log of logs.data) expect(JSON.stringify(log.payload)).toContain(email);
  } finally {
    await db.from('webhook_endpoints').delete().eq('id', id).throwOnError();
    for (const table of ['issued_licenses', 'user_product_access', 'payment_transactions', 'subscriptions'])
      await db.from(table).delete().eq('product_id', id).throwOnError();
    await db.from('products').delete().eq('id', id).throwOnError();
    await db.auth.admin.deleteUser(buyer);
  }
});
