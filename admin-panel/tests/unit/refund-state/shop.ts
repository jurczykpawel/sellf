/**
 * Refund tests on the real database through the real routes and webhook handlers; only Stripe is fake.
 * Charge and refund objects start from recorded Stripe payloads. Import this file first: it mocks Stripe.
 * REQUIRES: Supabase running locally.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, vi } from 'vitest';
import recordedCharge from '../../fixtures/stripe/charge_full_current.json';
import recordedRefund from '../../fixtures/stripe/refund_failed_current.json';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const hoisted = vi.hoisted(() => ({
  admin: '', signature: '', beforeRpc: null as null | ((name: string) => Promise<void>),
  stripe: null as unknown,
}));
export const h = hoisted;
vi.mock('@/lib/stripe/server', async () => {
  const { default: StripeSdk } = await import('stripe');
  return { getStripeServer: async () => hoisted.stripe,
    verifyWebhookSignature: async (body: string, signature: string) => new StripeSdk('sk_test_fixture').webhooks.constructEvent(body, signature, 'whsec_fixture') };
});
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'stripe-signature': h.signature }), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: (task: unknown) => { if (typeof task === 'function') void task(); } }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({
  method: 'api_key', admin: { userId: h.admin }, apiKey: { id: h.admin }, supabase: await gatedAdmin() }) }));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: async (fn: (ctx: unknown) => unknown) => fn({ user: { id: h.admin }, dataClient: await gatedAdmin() }) }));

/** The admin client, with a hook before an RPC so a test can put another write in between. */
async function gatedAdmin() {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  const client = createAdminClient();
  const rpc = client.rpc.bind(client);
  client.rpc = ((name: string, args: never) => h.beforeRpc
    ? h.beforeRpc(name).then(() => rpc(name as never, args)) : rpc(name as never, args)) as typeof client.rpc;
  return client;
}

export async function db() {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  return createAdminClient();
}

// ===== psql =====
const PSQL = () => ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'];
export function sql(statement: string): string {
  return execFileSync('docker', PSQL(), { input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
export const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const open = new Set<() => void>();
// A failed assertion must not leave a transaction holding locks.
afterEach(async () => { open.forEach(close => close()); open.clear(); h.beforeRpc = null; await pause(200); });
/** A second database session with its own open transaction. `send` resolves once the statements have run. */
export function session() {
  const child = spawn('docker', PSQL(), { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '', marks = 0;
  child.stdout.on('data', chunk => { out += chunk; });
  child.stderr.on('data', chunk => { err += chunk; });
  const closed = new Promise<number | null>(resolve => child.on('close', resolve));
  open.add(() => child.stdin.end());
  return {
    send(statement: string): Promise<void> {
      const mark = `done-${++marks}`;
      child.stdin.write(`${statement}\n\\echo ${mark}\n`);
      return new Promise((resolve, reject) => {
        const timer = setInterval(() => {
          if (out.includes(mark)) { clearInterval(timer); resolve(); }
          else if (child.exitCode !== null) { clearInterval(timer); reject(new Error(err)); }
        }, 20);
      });
    },
    async end(): Promise<void> { child.stdin.end(); if (await closed !== 0) throw new Error(err); },
  };
}
export const serviceRole = `SET request.jwt.claims='{"role":"service_role"}';`;

// ===== Stripe =====
type Refund = Stripe.Refund;
interface Payment { amount: number; metadata: Record<string, string>; refunds: Refund[] }

export function fakeStripe() {
  const payments = new Map<string, Payment>();
  const keys = new Map<string, { params: string; refund: Refund }>();
  const state = { refuse: false, delayMs: 0 };
  const returned = (p: Payment) => p.refunds.filter(r => r.status !== 'failed' && r.status !== 'canceled').reduce((sum, r) => sum + r.amount, 0);
  const charge = (pi: string): Stripe.Charge => {
    const p = payments.get(pi)!;
    return { ...recordedCharge, id: `ch_${pi}`, payment_intent: pi, amount: p.amount, amount_captured: p.amount, currency: 'pln',
      amount_refunded: returned(p), refunded: returned(p) >= p.amount, metadata: p.metadata,
      refunds: { object: 'list', data: [...p.refunds], has_more: false, url: '' } } as unknown as Stripe.Charge;
  };
  const all = () => [...payments.values()].flatMap(p => p.refunds);
  /** A refund made in Stripe (dashboard or API), newest first as Stripe lists them. */
  function refund(pi: string, amount: number, metadata: Record<string, string> = {}): Refund {
    const made = { ...recordedRefund, id: `re_${randomUUID().replaceAll('-', '')}`, amount, currency: 'pln', status: 'succeeded',
      charge: `ch_${pi}`, payment_intent: pi, metadata, reason: null, failure_reason: null, created: Math.floor(Date.now() / 1000) - 1 } as unknown as Refund;
    payments.get(pi)!.refunds.unshift(made);
    return made;
  }
  const client = {
    charges: { retrieve: async (id: string) => charge(id.slice(3)) },
    refunds: {
      list: async ({ payment_intent, charge: chargeId }: { payment_intent?: string; charge?: string }) =>
        ({ data: [...payments.get(payment_intent ?? chargeId!.slice(3))!.refunds] }),
      retrieve: async (id: string) => all().find(r => r.id === id)!,
      create: async (params: { payment_intent: string; amount: number; metadata: Record<string, string> }, options?: { idempotencyKey?: string }) => {
        const known = options?.idempotencyKey ? keys.get(options.idempotencyKey) : undefined;
        if (known) {
          if (known.params !== JSON.stringify(params)) throw new Stripe.errors.StripeIdempotencyError({ type: 'idempotency_error', message: 'Keys differ' });
          return { ...known.refund, lastResponse: { headers: { 'idempotent-replayed': 'true' } } };
        }
        if (state.refuse) throw new Stripe.errors.StripeInvalidRequestError({ type: 'invalid_request_error', message: 'Refused' });
        const made = refund(params.payment_intent, params.amount, params.metadata);
        if (options?.idempotencyKey) keys.set(options.idempotencyKey, { params: JSON.stringify(params), refund: made });
        await pause(state.delayMs);
        return made;
      },
    },
    paymentIntents: { retrieve: async (id: string) => ({ id, metadata: payments.get(id)!.metadata }) },
    checkout: { sessions: { list: async () => ({ data: [] }) } },
    invoicePayments: { list: async () => ({ data: [] }) },
    disputes: { retrieve: async (id: string) => state.disputes.get(id)! },
  };
  Object.assign(state, { disputes: new Map<string, unknown>() });
  h.stripe = client;
  return {
    state: state as typeof state & { disputes: Map<string, unknown> }, refund, charge,
    pay(pi: string, amount = 10000, metadata: Record<string, string> = {}) { payments.set(pi, { amount, metadata, refunds: [] }); },
    refunds: (pi: string) => payments.get(pi)!.refunds,
  };
}

// ===== webhook =====
export async function deliver(type: string, object: unknown): Promise<number> {
  const { POST } = await import('@/app/api/webhooks/stripe/route');
  const body = JSON.stringify({ id: `evt_${randomUUID().replaceAll('-', '')}`, object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object } });
  h.signature = new Stripe('sk_test_fixture').webhooks.generateTestHeaderString({ payload: body, secret: 'whsec_fixture' });
  return (await POST(new NextRequest('http://localhost/api/webhooks/stripe', { method: 'POST', body }))).status;
}

// ===== fixtures =====
export async function account(email: string, confirmed = true): Promise<string> {
  const created = await (await db()).auth.admin.createUser({ email, email_confirm: confirmed });
  if (created.error) throw created.error;
  return created.data.user.id;
}
export async function administrator(): Promise<string> {
  const id = await account(`admin-${randomUUID()}@example.com`);
  sql(`INSERT INTO public.admin_users(user_id) VALUES('${id}') ON CONFLICT DO NOTHING;`);
  return h.admin = id;
}
const products = new Set<string>();
// Orders left behind would count in the shop-wide statistics other tests read.
afterAll(() => {
  if (!products.size) return;
  const ids = [...products].map(id => `'${id}'`).join(',');
  sql(`DELETE FROM public.payment_transactions WHERE product_id IN (${ids});
    DELETE FROM public.admin_actions WHERE details->>'product_id' IN (${ids});
    DELETE FROM public.bundle_items WHERE bundle_product_id IN (${ids});
    DELETE FROM public.products WHERE id IN (${ids});`);
});
export function product(name: string, extra: { bundle?: boolean } = {}): string {
  const id = randomUUID();
  products.add(id);
  sql(`INSERT INTO public.products(id,name,slug,price,currency,is_refundable,is_bundle) VALUES('${id}','${name}','rs-${id}',100,'PLN',true,${!!extra.bundle});`);
  return id;
}

export interface Order { id: string; pi: string; email: string; user: string | null; product: string; bump: string; component: string; all: string[] }

/** A paid order of a bundle with one component and an order bump, held by an account or waiting for a guest. */
export async function order(options: { guest?: boolean; transfer?: boolean } = {}): Promise<Order> {
  const id = randomUUID(), pi = `pi_${id.replaceAll('-', '')}`, email = `rs-${id}@example.com`;
  const main = product('Refund bundle', { bundle: true }), component = product('Refund component'), bump = product('Refund bump');
  sql(`INSERT INTO public.bundle_items(bundle_product_id,component_product_id) VALUES('${main}','${component}');`);
  const user = options.guest ? null : await account(email);
  sql(`INSERT INTO public.payment_transactions(id,product_id,user_id,customer_email,session_id,stripe_payment_intent_id,amount,currency,status,payment_provider,pricing_snapshot_version,paid_at)
      VALUES('${id}','${main}',${user ? `'${user}'` : 'NULL'},'${email}',${options.transfer ? 'NULL,NULL' : `'${pi}','${pi}'`},10000,'PLN','completed','${options.transfer ? 'bank_transfer' : 'stripe'}',1,now());
    INSERT INTO public.payment_line_items(transaction_id,product_id,item_type,quantity,unit_price,total_price,currency,product_name)
      VALUES('${id}','${main}','main_product',1,80,80,'PLN','Refund bundle'),('${id}','${bump}','order_bump',1,20,20,'PLN','Refund bump');
    INSERT INTO public.order_bundle_components(transaction_id,bundle_product_id,component_product_id) VALUES('${id}','${main}','${component}') ON CONFLICT DO NOTHING;
    ${user ? `BEGIN; SELECT set_config('sellf.paid_order','${id}',true);
      SELECT public.grant_product_and_bundle_components('${user}','${main}',NULL,'${id}');
      SELECT public.grant_product_and_bundle_components('${user}','${bump}',NULL,'${id}'); COMMIT;`
    : `INSERT INTO public.guest_purchases(product_id,customer_email,transaction_amount,session_id,transaction_id)
      VALUES('${main}','${email}',10000,${options.transfer ? 'NULL' : `'${pi}'`},'${id}');`}`);
  return { id, pi, email, user, product: main, bump, component, all: [main, bump, component] };
}

export function row(o: Pick<Order, 'id'>): { status: string; refunded_amount: number; refund_id: string | null; refund_reason: string | null } {
  return JSON.parse(sql(`SELECT json_build_object('status',status,'refunded_amount',coalesce(refunded_amount,0),'refund_id',refund_id,'refund_reason',refund_reason)
    FROM public.payment_transactions WHERE id='${o.id}';`));
}
/** How many of the order's products the buyer's address holds now. */
export function held(o: Order): number {
  return Number(sql(`SELECT count(*) FROM public.user_product_access a JOIN auth.users u ON u.id=a.user_id
    WHERE u.email='${o.email}' AND a.product_id IN (${o.all.map(p => `'${p}'`)}) AND (a.access_expires_at IS NULL OR a.access_expires_at>now());`));
}
