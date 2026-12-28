/** Who resumes, how long an unpaid renewal keeps access, what integrators hear, and what a deleted account leaves. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { access, cleanup, db, grant, plan, shop, sql, type Shop } from '../subscription-access/shop';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';

const signedIn = vi.hoisted(() => ({ client: null as unknown, stripe: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => signedIn.client }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => signedIn.stripe }));

const extra = { products: [] as string[], endpoints: [] as string[] };
afterAll(() => {
  cleanup();
  if (extra.endpoints.length) sql(`DELETE FROM public.webhook_logs WHERE endpoint_id IN ('${extra.endpoints.join("','")}');
    DELETE FROM public.webhook_endpoints WHERE id IN ('${extra.endpoints.join("','")}')`);
});
beforeEach(() => { vi.restoreAllMocks(); });

async function signIn(s: Shop) {
  const password = `Terms-${randomUUID()}`;
  const { error } = await db.auth.admin.updateUserById(s.buyer, { password });
  if (error) throw error;
  const client: SupabaseClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const session = await client.auth.signInWithPassword({ email: s.email, password });
  if (session.error) throw session.error;
  signedIn.client = client;
}
async function press(action: 'cancel' | 'resume', sub: ReturnType<typeof plan>) {
  signedIn.stripe = { subscriptions: { update: async (_: string, p: { cancel_at_period_end: boolean }) => { sub.state.cancel = p.cancel_at_period_end; } } };
  const { POST } = action === 'cancel' ? await import('@/app/api/subscriptions/[id]/cancel/route') : await import('@/app/api/subscriptions/[id]/resume/route');
  const site = process.env.SITE_URL!;
  const response = await POST(new Request(`${site}/api/subscriptions`, { method: 'POST', headers: { origin: site, 'x-requested-with': 'XMLHttpRequest' } }),
    { params: Promise.resolve({ id: sub.rowId() }) });
  return { status: response.status, body: await response.json() };
}
const listed = async () => {
  const { GET } = await import('@/app/api/subscriptions/route');
  return (await (await GET()).json()).subscriptions as Array<{ stripe_subscription_id?: string; cancel_scheduled_by_buyer: boolean }>;
};
const flag = (sub: ReturnType<typeof plan>) => sql(`SELECT cancel_scheduled_by_buyer FROM public.subscriptions WHERE stripe_subscription_id='${sub.stripeId}'`);

describe('resuming a subscription', () => {
  it('is open to the buyer who cancelled it, until it renews again', async () => {
    const s = shop(); const sub = plan(s);
    await sub.bought(); await signIn(s);
    expect((await press('cancel', sub)).status).toBe(200);
    await sub.updated();
    expect(flag(sub)).toBe('t');
    expect((await press('resume', sub)).status).toBe(200);
    expect([flag(sub), sub.state.cancel]).toEqual(['f', false]);
  });

  it('is refused when the seller scheduled the end', async () => {
    const s = shop(); const sub = plan(s);
    await sub.bought(); await signIn(s);
    await sub.cancelAtPeriodEnd();
    const refused = await press('resume', sub);
    expect([refused.status, sub.state.cancel]).toEqual([409, true]);
    expect(refused.body.error).toMatch(/seller/);
    expect((await listed())[0].cancel_scheduled_by_buyer).toBe(false);
  });
});

const days = (s: Shop, n: number) => sql(`UPDATE public.products SET payment_grace_days=${n} WHERE id='${s.product}'`);
async function unpaidFor(ago: number, grace?: number) {
  const s = shop(); const sub = plan(s);
  if (grace !== undefined) days(s, grace);
  await sub.created(); await sub.paid(-ago);
  return { s, sub };
}

describe('an unpaid renewal', () => {
  it('keeps access for 14 days by default, and a payment restores it', async () => {
    const { s, sub } = await unpaidFor(5);
    await sub.failed();
    expect(access(s)).toBe('9');
    sub.state.status = 'active';
    await sub.paid();
    expect(access(s)).toBe('open');
  });

  it('ends after the grace days while Stripe keeps it past_due', async () => {
    const { s, sub } = await unpaidFor(30);
    await sub.failed();
    await sub.updated();
    expect(access(s)).toBe('0');
  });

  it('ends at once with 0 days and returns with a later payment', async () => {
    const { s, sub } = await unpaidFor(0.01, 0);
    await sub.failed();
    expect(access(s)).toBe('0');
    sub.state.status = 'active';
    await sub.updated();
    expect(access(s)).toBe('open');
  });

  it('counts the days of each product on its own, for a paused subscription too', async () => {
    const short = await unpaidFor(5, 0);
    const long = await unpaidFor(5, 30);
    short.sub.state.status = 'paused'; long.sub.state.status = 'paused';
    await short.sub.updated(); await long.sub.updated();
    expect([access(short.s), access(long.s)]).toEqual(['0', '25']);
  });

  it('leaves access from another source', async () => {
    const s = shop(); const sub = plan(s);
    days(s, 0);
    grant(s, `now() + interval '60 days'`);
    await sub.created(); await sub.paid(-1);
    await sub.failed();
    expect(access(s)).toBe('60');
  });
});

describe('failed payment attempts', () => {
  it('each reaches the integration once', async () => {
    const s = shop(); const sub = plan(s);
    await sub.bought();
    const endpoint = sql(`INSERT INTO public.webhook_endpoints(url,events,product_filter_mode,secret) VALUES('https://hooks.example.com/${randomUUID()}',ARRAY['invoice.payment_failed'],'selected','s') RETURNING id`).split('\n')[0];
    extra.endpoints.push(endpoint);
    sql(`INSERT INTO public.webhook_endpoint_products(webhook_endpoint_id,product_id) VALUES('${endpoint}','${s.product}')`);
    vi.spyOn(WebhookDispatcher, 'dispatch').mockResolvedValue({ ok: true, httpStatus: 200, responseBody: '', errorMessage: null, durationMs: 1 } as never);
    for (const attempt of [1, 2, 2, 3]) await sub.failed(attempt);
    expect(sql(`SELECT count(*) FROM public.webhook_logs WHERE endpoint_id='${endpoint}' AND event_type='invoice.payment_failed'`)).toBe('3');
  });
});

describe('an unpaid subscription of a guest', () => {
  it('links no Stripe customer to the account of the typed address', async () => {
    const s = shop(); const sub = plan(s);
    sub.state.status = 'incomplete';
    await sub.created();
    expect(sql(`SELECT count(*) FROM public.stripe_customers WHERE user_id='${s.buyer}'`)).toBe('0');
  });

  it('is listed only after the first payment', async () => {
    const s = shop(); const sub = plan(s);
    sub.state.status = 'incomplete';
    await sub.created(); await signIn(s);
    expect(await listed()).toEqual([]);
    sub.state.status = 'active';
    await sub.paid();
    expect(await listed()).toHaveLength(1);
  });
});

describe('a deleted account', () => {
  async function guestCourse() {
    const email = `gone-${randomUUID().slice(0, 8)}@example.com`;
    const product = sql(`INSERT INTO public.products(name,slug,price,currency,auto_grant_duration_days) VALUES('Course','gone-${randomUUID().slice(0, 8)}',100,'PLN',365) RETURNING id`).split('\n')[0];
    extra.products.push(product);
    const session = `cs_test_${randomUUID().replaceAll('-', '')}`;
    const buy = async () => {
      const { data, error } = await db.rpc('process_stripe_payment_completion_with_bump', { session_id_param: session, product_id_param: product,
        customer_email_param: email, amount_total: 10000, currency_param: 'PLN', stripe_payment_intent_id: `pi_${session.slice(8)}` });
      if (error || !data.success) throw new Error(JSON.stringify(error ?? data));
    };
    const signUp = async () => (await db.auth.admin.createUser({ email, email_confirm: true })).data.user!.id;
    const owns = (id: string) => sql(`SELECT count(*) FROM public.user_product_access WHERE user_id='${id}' AND product_id='${product}'`);
    return { email, product, buy, signUp, owns };
  }

  it('does not get a claimed guest purchase again, also when the payment is delivered again', async () => {
    const course = await guestCourse();
    await course.buy();
    const first = await course.signUp();
    expect(course.owns(first)).toBe('1');
    expect((await db.auth.admin.deleteUser(first)).error).toBeNull();
    const second = await course.signUp();
    expect(course.owns(second)).toBe('0');
    await course.buy();
    expect(course.owns(second)).toBe('0');
    await db.auth.admin.deleteUser(second);
  });

  it('leaves a purchase nobody claimed yet to be claimed in full', async () => {
    const course = await guestCourse();
    await course.buy();
    const id = await course.signUp();
    expect(sql(`SELECT round(extract(epoch FROM access_expires_at - now()) / 86400) FROM public.user_product_access WHERE user_id='${id}' AND product_id='${course.product}'`)).toBe('365');
    await db.auth.admin.deleteUser(id);
  });

  afterAll(() => {
    if (!extra.products.length) return;
    const list = `('${extra.products.join("','")}')`;
    sql(`DELETE FROM public.guest_purchases WHERE product_id IN ${list}; DELETE FROM public.payment_transactions WHERE product_id IN ${list};
      DELETE FROM public.products WHERE id IN ${list};`);
  });
});
