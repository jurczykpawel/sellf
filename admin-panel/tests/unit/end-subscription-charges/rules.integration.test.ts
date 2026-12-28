/**
 * Removing access from a subscriber: the panel knows the subscription still charges, and can end the charges first.
 * Real routes, webhook handlers and database; only Stripe is a fake.
 * @see src/app/api/users/[id]/access/route.ts
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import Stripe from 'stripe';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { access, cleanup, db, grant, plan, sellsLicenses, shop, sql, type Shop } from '../subscription-access/shop';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { DELETE, GET } from '@/app/api/users/[id]/access/route';

const signedIn = vi.hoisted(() => ({ client: null as unknown, stripe: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => signedIn.client }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => signedIn.stripe }));
vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));

const extra = { endpoints: [] as string[], products: [] as string[] };
afterAll(() => {
  if (extra.endpoints.length) sql(`DELETE FROM public.webhook_logs WHERE endpoint_id IN ('${extra.endpoints.join("','")}');
    DELETE FROM public.webhook_endpoints WHERE id IN ('${extra.endpoints.join("','")}')`);
  cleanup();
  if (extra.products.length) sql(`DELETE FROM public.user_product_access WHERE product_id IN ('${extra.products.join("','")}');
    DELETE FROM public.subscriptions WHERE product_id IN ('${extra.products.join("','")}');
    DELETE FROM public.products WHERE id IN ('${extra.products.join("','")}')`);
});
beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(WebhookDispatcher, 'dispatch').mockResolvedValue({ ok: true, httpStatus: 200, responseBody: '', errorMessage: null, durationMs: 1 } as never);
});

async function signIn(id: string) {
  const password = `End-${randomUUID()}`;
  const { data, error } = await db.auth.admin.updateUserById(id, { password });
  if (error) throw error;
  const client: SupabaseClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const session = await client.auth.signInWithPassword({ email: data.user.email!, password });
  if (session.error) throw session.error;
  signedIn.client = client;
}

type Plan = ReturnType<typeof plan>;
/** Stripe for several subscriptions at once; `during` runs inside a cancel, after Stripe has ended the subscription. */
function stripeWith(subs: Plan[], during: (sub: Plan) => Promise<void> = async () => {}) {
  const cancelled: string[] = [];
  const known = (id: string) => subs.find(sub => sub.stripeId === id);
  const missing = () => new Stripe.errors.StripeInvalidRequestError({ type: 'invalid_request_error', message: 'No such subscription', statusCode: 404, code: 'resource_missing' } as never);
  signedIn.stripe = { subscriptions: {
    retrieve: async (id: string) => {
      const sub = known(id);
      if (!sub) throw missing();
      return { id, status: sub.state.status };
    },
    cancel: async (id: string, ...options: unknown[]) => {
      expect(options).toEqual([]);
      const sub = known(id)!;
      cancelled.push(id);
      sub.state.status = 'canceled';
      sub.state.endedAt = Math.floor(Date.now() / 1000);
      await during(sub);
    },
  } };
  return cancelled;
}

const url = (s: Shop, query = '') => `${process.env.SITE_URL}/api/users/${s.buyer}/access${query}`;
const params = (s: Shop) => ({ params: Promise.resolve({ id: s.buyer }) });
async function remove(s: Shop, query = '', product = s.product) {
  const site = process.env.SITE_URL!;
  const response = await DELETE(new NextRequest(url(s, `?product_id=${product}${query}`), { method: 'DELETE', headers: { origin: site, 'x-requested-with': 'XMLHttpRequest' } }), params(s));
  return { status: response.status, body: await response.json() };
}
const end = (s: Shop, query = '') => remove(s, `&end_subscription=true${query}`);
async function charges(s: Shop, product = s.product) {
  const body = await (await GET(new NextRequest(url(s)), params(s))).json();
  return body.access.find((a: { product_id: string }) => a.product_id === product)?.charges_subscription as boolean | undefined;
}

/** A buyer with a working subscription, seen by the signed-in administrator. */
async function subscriber(status = 'active', s = shop()) {
  const sub = plan(s);
  if (status === 'trialing') { sub.state.status = status; await sub.created(); }
  else await sub.bought();
  await signIn(s.admin);
  return { s, sub };
}
function canceledEvents(s: Shop) {
  const endpoint = sql(`INSERT INTO public.webhook_endpoints(url,events,product_filter_mode,secret) VALUES('https://hooks.example.com/${randomUUID()}',ARRAY['subscription.canceled'],'selected','s') RETURNING id`).split('\n')[0];
  extra.endpoints.push(endpoint);
  sql(`INSERT INTO public.webhook_endpoint_products(webhook_endpoint_id,product_id) VALUES('${endpoint}','${s.product}')`);
  return () => sql(`SELECT count(*) FROM public.webhook_logs WHERE endpoint_id='${endpoint}'`);
}
const revokedEvents = (s: Shop) => sql(`SELECT count(*) FROM public.business_events WHERE event_type='access.revoked' AND product_id='${s.product}'`);
const audit = (s: Shop) => sql(`SELECT coalesce(string_agg(coalesce(new_values->>'action', old_values->>'action'), ',' ORDER BY performed_at), '') FROM public.audit_log
  WHERE performed_by='${s.admin}' AND user_id='${s.buyer}' AND coalesce(new_values->>'action', old_values->>'action') IN ('subscription_cancel_requested','admin_revoke_access')`);
const status = (sub: Plan) => sql(`SELECT status FROM public.subscriptions WHERE stripe_subscription_id='${sub.stripeId}'`);

describe('removal that works as before', () => {
  it('removes access given by hand', async () => {
    const s = shop(); grant(s); await signIn(s.admin);
    stripeWith([]);
    expect((await remove(s)).status).toBe(200);
    expect(access(s)).toBe('none');
  });

  it('removes only the access of a subscriber when the parameter is absent', async () => {
    const { s, sub } = await subscriber();
    const cancelled = stripeWith([sub]);
    expect((await remove(s)).status).toBe(200);
    expect([access(s), cancelled, status(sub), audit(s)]).toEqual(['none', [], 'active', 'admin_revoke_access']);
  });

  it('keeps the paid period of a subscription the buyer cancelled', async () => {
    const { s, sub } = await subscriber();
    await sub.cancelAtPeriodEnd();
    expect(access(s)).not.toBe('none');
  });
});

describe('the panel knows the subscription still charges', () => {
  it.each(['trialing', 'active', 'past_due', 'unpaid', 'paused'])('%s: yes', async (state) => {
    const { s, sub } = await subscriber();
    sql(`UPDATE public.subscriptions SET status='${state}' WHERE stripe_subscription_id='${sub.stripeId}'`);
    // unpaid access is over for the buyer; the seller can still hold an entry given by hand
    if (access(s) === 'none') grant(s);
    expect(await charges(s)).toBe(true);
  });

  it('no once the buyer has cancelled, although access lasts', async () => {
    const { s, sub } = await subscriber();
    await sub.cancelAtPeriodEnd();
    expect(await charges(s)).toBe(false);
  });

  it('no for access given by hand, and for a product of a bundle bought as a subscription', async () => {
    const s = shop();
    const part = sql(`INSERT INTO public.products(name,slug,price,currency) VALUES('Part','part-${randomUUID().slice(0, 8)}',10,'PLN') RETURNING id`).split('\n')[0];
    extra.products.push(part);
    await subscriber('active', s);
    sql(`INSERT INTO public.user_product_access(user_id,product_id) VALUES('${s.buyer}','${part}')`);
    expect([await charges(s), await charges(s, part)]).toEqual([true, false]);
  });
});

describe('ending the charges', () => {
  it('cancels in Stripe after the intent is on record, then removes the access', async () => {
    const { s, sub } = await subscriber();
    const events = canceledEvents(s);
    let inside: string[] = [];
    const cancelled = stripeWith([sub], async () => { inside = [audit(s), access(s)]; });
    expect((await end(s)).status).toBe(200);
    expect(cancelled).toEqual([sub.stripeId]);
    expect(inside).toEqual(['subscription_cancel_requested', 'open']);
    await sub.deleted();
    expect([status(sub), access(s), events(), revokedEvents(s)]).toEqual(['canceled', 'none', '1', '1']);
    expect(audit(s)).toBe('subscription_cancel_requested,admin_revoke_access');
  });

  it.each(['active', 'trialing'])('%s: the same end when the webhook arrives before the access is removed', async (state) => {
    const { s, sub } = await subscriber(state);
    const events = canceledEvents(s);
    stripeWith([sub], ended => ended.deleted());
    expect((await end(s)).status).toBe(200);
    expect([status(sub), access(s), events(), revokedEvents(s)]).toEqual(['canceled', 'none', '1', '1']);
  });

  it('revokes the chosen license when the webhook has already removed the access', async () => {
    const s = shop(); await sellsLicenses(s);
    const { sub } = await subscriber('trialing', s);
    const row = sql(`SELECT id FROM public.user_product_access WHERE user_id='${s.buyer}' AND product_id='${s.product}'`);
    sql(`UPDATE public.user_product_access SET license_requested=true WHERE id='${row}';
      INSERT INTO public.issued_licenses(seller_id,original_seller_id,product_id,email,user_id,order_id,access_grant_id,kid,license_key,issuance_source)
      VALUES('${s.admin}','${s.admin}','${s.product}','${s.email}','${s.buyer}','access_${row}','${row}','k','key-${randomUUID()}','manual')`);
    stripeWith([sub], ended => ended.deleted());
    expect((await end(s, '&revoke_license=true')).status).toBe(200);
    expect(sql(`SELECT count(*) FROM public.issued_licenses WHERE product_id='${s.product}' AND revoked_at IS NULL`)).toBe('0');
  });

  it('leaves an unticked license until the end of the paid period', async () => {
    const s = shop(); await sellsLicenses(s);
    const { sub } = await subscriber('active', s);
    const left = () => sql(`SELECT revoked_at IS NULL, round(extract(epoch FROM expires_at - now()) / 86400) FROM public.issued_licenses WHERE product_id='${s.product}'`);
    stripeWith([sub]);
    
    expect((await end(s, '&revoke_license=false')).status).toBe(200);
    await sub.deleted();
    expect(left()).toBe('t|30');
  });

  it('ends every subscription of this person to this product, and no other', async () => {
    const { s, sub } = await subscriber();
    const second = plan(s); await second.bought();
    const other = shop(); const theirs = plan({ ...other, product: s.product }); await theirs.bought();
    const cancelled = stripeWith([sub, second, theirs]);
    expect((await end(s, `&subscription_id=${theirs.stripeId}`)).status).toBe(200);
    expect(cancelled.sort()).toEqual([sub.stripeId, second.stripeId].sort());
  });

  it('keeps the access when Stripe does not answer', async () => {
    const { s, sub } = await subscriber();
    stripeWith([sub], async () => {});
    (signedIn.stripe as { subscriptions: { cancel: () => Promise<never> } }).subscriptions.cancel = async () => { throw new Error('timeout'); };
    const refused = await end(s);
    expect([refused.status, refused.body.error_code]).toEqual([502, 'SUBSCRIPTION_CANCEL_FAILED']);
    expect([access(s), audit(s)]).toEqual(['open', 'subscription_cancel_requested']);
  });

  it('finishes a retry after a database error without a second cancel', async () => {
    const { s, sub } = await subscriber();
    const cancelled = stripeWith([sub]);
    const name = `refuse_${s.buyer.replaceAll('-', '')}`;
    sql(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$;
      CREATE TRIGGER ${name} BEFORE DELETE ON public.user_product_access FOR EACH ROW WHEN (OLD.user_id='${s.buyer}') EXECUTE FUNCTION public.${name}()`);
    try {
      expect((await end(s)).status).toBe(500);
    } finally {
      sql(`DROP TRIGGER ${name} ON public.user_product_access; DROP FUNCTION public.${name}()`);
    }
    expect((await end(s)).status).toBe(200);
    expect([cancelled.length, access(s)]).toEqual([1, 'none']);
  });

  it('counts a subscription Stripe does not have as ended and reports it once', async () => {
    const { s, sub } = await subscriber();
    const events = canceledEvents(s);
    stripeWith([]);
    expect((await end(s)).status).toBe(200);
    expect([status(sub), access(s), events()]).toEqual(['canceled', 'none', '1']);
    expect((await end(s)).status).toBe(200);
    expect(events()).toBe('1');
  });

  it.each(['user_product_access', 'subscriptions'])('stops before Stripe when %s cannot be read', async (table) => {
    const { s, sub } = await subscriber();
    const cancelled = stripeWith([sub]);
    // The second read happens only once the access row is gone.
    if (table === 'subscriptions') sql(`DELETE FROM public.user_product_access WHERE user_id='${s.buyer}'`);
    const before = [access(s), audit(s)];
    sql(`REVOKE SELECT ON public.${table} FROM service_role`);
    let refused;
    try {
      refused = await end(s);
    } finally {
      sql(`GRANT SELECT ON public.${table} TO service_role`);
    }
    expect([refused.status, refused.body.error]).toEqual([500, 'Failed to remove access']);
    expect([cancelled, access(s), audit(s)]).toEqual([[], ...before]);
  });

  it('answers 404 for a person with neither access nor a subscription of the product', async () => {
    const s = shop(); await signIn(s.admin); stripeWith([]);
    expect((await end(s)).status).toBe(404);
  });

  it('is refused to someone who is not an administrator, and in the demo', async () => {
    const { s, sub } = await subscriber();
    const cancelled = stripeWith([sub]);
    await signIn(s.buyer);
    expect((await end(s)).status).toBe(401);
    await signIn(s.admin);
    vi.stubEnv('DEMO_MODE', 'true');
    expect((await end(s)).status).toBe(403);
    vi.unstubAllEnvs();
    expect([cancelled, access(s), audit(s)]).toEqual([[], 'open', '']);
  });
});
