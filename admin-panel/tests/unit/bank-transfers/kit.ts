/**
 * Unpaid transfer orders through the real route, admin operation and reservation job; only Stripe,
 * captcha and the invoice provider are fake. Time passes by moving the dates of the test's own order.
 * Import this file first: it mocks modules. REQUIRES: Supabase running locally.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { db, network, product as shopProduct, transfer, visitor } from '../../helpers/shop-checkout';
import { execFileSync } from 'node:child_process';
import { getTestDatabaseContainer } from '../../helpers/database-container';

const hoisted = vi.hoisted(() => ({
  user: null as null | { id: string; email: string }, tasks: [] as Array<Promise<unknown>>,
  autoInvoice: false, invoiced: [] as string[],
}));
export const h = hoisted;
export const sql = (statement: string): string => execFileSync('docker', ['exec', '-i', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
  { input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
export const serviceRole = `SET request.jwt.claims='{"role":"service_role"}';`;
vi.mock('next/headers', async () => {
  const { visitor: from } = await import('../../helpers/shop-checkout');
  return { headers: async () => new Headers({ 'x-forwarded-for': from.ip }), cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }) };
});
vi.mock('@/lib/supabase/server', async () => {
  const { anonClient } = await import('../../helpers/shop-checkout');
  const createClient = async () => {
    const client = anonClient();
    client.auth.getUser = (async () => ({ data: { user: hoisted.user }, error: null })) as typeof client.auth.getUser;
    return client;
  };
  return { createClient, createPublicClient: () => anonClient() };
});
vi.mock('@/lib/stripe/server', async () => {
  const { stripe } = await import('../../helpers/shop-checkout');
  return { getStripeServer: async () => stripe };
});
vi.mock('@/lib/captcha/verify', () => ({ verifyCaptchaToken: async () => ({ success: true }) }));
vi.mock('@/lib/actions/validate-email', () => ({ validateEmailAction: async () => ({ isValid: true, isDisposable: false }) }));
vi.mock('@/lib/invoicing/config', () => ({
  readInvoiceConfig: async () => hoisted.autoInvoice
    ? { provider: 'fakturownia', mode: 'auto', domain: 'bank-transfers.test', instance_id: 'bt', token: 'x', exemption: 'art. 113', template: '{product}', auto_since: null } : null,
  configuredProvider: async () => ({
    id: 'fakturownia', findByExternalKey: async () => null, markPaid: async () => ({ success: true }),
    issue: async (input: { externalKey: string }) => { hoisted.invoiced.push(input.externalKey); return { success: true, id: input.externalKey, number: 'FV/1', viewUrl: 'https://invoices.invalid/1' }; },
  }),
}));
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(),
  after: (task: () => Promise<unknown>) => { hoisted.tasks.push(Promise.resolve(task())); } }));
process.env.TRUSTED_PROXY = 'true';

let admin = '', saved = '';
const products = new Set<string>(), coupons = new Set<string>(), accounts = new Set<string>();
export const config = (values: string) => sql(`UPDATE public.bank_transfer_config SET ${values};`);
const enabled = () => config(`bank_transfer_enabled=true,bank_account_holder='Fixture Shop',bank_account_number='PL61109010140000071219812874',
  bank_transfer_due_days=14,bank_transfer_grant_access_on_placement=DEFAULT,bank_transfer_max_unpaid_per_email=3,
  reservation_enabled=true,reservation_reminder_hours=24,reservation_release_hours=48,declared_hold_hours=72`);

beforeAll(async () => {
  saved = sql('SELECT row_to_json(c) FROM public.bank_transfer_config c;');
  admin = await account(`bt-admin-${randomUUID()}@example.com`);
  sql(`INSERT INTO public.admin_users(user_id) VALUES('${admin}');`);
});
beforeAll(() => { enabled(); });
afterEach(async () => { await settled(); h.user = null; h.autoInvoice = false; h.invoiced.length = 0; enabled(); });

// Orders left behind would count in the shop-wide statistics other tests read.
afterAll(async () => {
  sql(`UPDATE public.bank_transfer_config c SET (bank_transfer_enabled,bank_account_holder,bank_account_number,bank_name,bank_transfer_title_template,
      bank_transfer_due_days,bank_transfer_grant_access_on_placement,bank_transfer_max_unpaid_per_email,reservation_enabled,reservation_reminder_hours,
      reservation_release_hours,declared_hold_hours)=(SELECT r.bank_transfer_enabled,r.bank_account_holder,r.bank_account_number,r.bank_name,
      r.bank_transfer_title_template,r.bank_transfer_due_days,r.bank_transfer_grant_access_on_placement,r.bank_transfer_max_unpaid_per_email,
      r.reservation_enabled,r.reservation_reminder_hours,r.reservation_release_hours,r.declared_hold_hours
      FROM jsonb_populate_record(NULL::public.bank_transfer_config,'${saved}') r);`);
  if (products.size) {
    const ids = [...products].map(id => `'${id}'`).join(',');
    sql(`DELETE FROM public.invoices WHERE transaction_id IN (SELECT id FROM public.payment_transactions WHERE product_id IN (${ids}));
      DELETE FROM public.payment_transactions WHERE product_id IN (${ids}); DELETE FROM public.products WHERE id IN (${ids});`);
  }
  for (const id of coupons) sql(`DELETE FROM public.coupon_redemptions WHERE coupon_id='${id}'; DELETE FROM public.coupons WHERE id='${id}';`);
  sql(`DELETE FROM public.admin_users WHERE user_id='${admin}';`);
  for (const id of accounts) await db.auth.admin.deleteUser(id);
});

export async function settled() { while (h.tasks.length) await Promise.all(h.tasks.splice(0)); }
export async function account(email: string): Promise<string> {
  await settled();
  const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
  // The mail about an earlier guest order may have created the account already.
  if (error && error.code !== 'email_exists') throw error;
  const id = data.user?.id ?? sql(`UPDATE auth.users SET email_confirmed_at=coalesce(email_confirmed_at,now()) WHERE email='${email}' RETURNING id;`);
  accounts.add(id);
  return id;
}
export async function signIn(email: string): Promise<string> {
  const id = await account(email);
  h.user = { id, email };
  return id;
}

const buyerModule = { id: 'buyer', types: ['person'], bank_transfer_for: ['person'] };
export async function product(values: Record<string, unknown> = {}) {
  const made = await shopProduct({ checkout_profile: { v: 1, modules: [buyerModule] }, ...values });
  products.add(made.id);
  return made;
}
export function coupon(productId: string, limit: number) {
  const id = randomUUID(), code = `BT${id.slice(0, 8).toUpperCase()}`;
  coupons.add(id);
  sql(`INSERT INTO public.coupons(id,code,name,discount_type,discount_value,allowed_product_ids,usage_limit_global,usage_limit_per_user)
    VALUES('${id}','${code}','Transfer code','percentage',50,'["${productId}"]',${limit},1);`);
  return { id, code };
}
export async function session(capacity = 5) {
  const course = await product({ event_mode: true });
  const made = await db.from('product_sessions').insert({ product_id: course.id, starts_at: new Date(Date.now() + 90 * 86400_000).toISOString(), capacity }).select().single().throwOnError();
  await db.from('product_price_tiers').insert({ session_id: made.data!.id, price: 100, sort: 0 }).throwOnError();
  return { productId: course.id, sessionId: made.data!.id as string };
}

/** One visitor places an order from the given network (a new one by default). */
export async function place(body: { productId: string; email: string } & Record<string, unknown>, from = network()) {
  visitor.ip = from;
  const answer = await transfer({ moduleValues: { buyer: { type: 'person', first_name: 'Ann', last_name: 'Buyer', email: body.email } }, ...body });
  await settled();
  return { status: answer.status as number, id: answer.body.orderId as string, body: answer.body };
}
export const order = async (id: string) => (await db.from('payment_transactions').select('*').eq('id', id).single().throwOnError()).data!;
export const invoice = async (id: string) => (await db.from('invoices').select('*').eq('transaction_id', id).maybeSingle()).data;
export const used = async (couponId: string) => (await db.from('coupons').select('current_usage_count').eq('id', couponId).single()).data!.current_usage_count;
export const seats = (id: string) => sql(`SELECT coalesce(string_agg(status,',' ORDER BY status),'') FROM public.seat_reservations WHERE transaction_id='${id}';`);
export const hasAccess = (userId: string, productId: string) => Number(sql(`SELECT count(*) FROM public.user_product_access WHERE user_id='${userId}' AND product_id='${productId}';`)) === 1;

/** Moves the order into the past, as if `days` had gone by since it was placed. */
export function elapse(id: string, days: number) {
  sql(`UPDATE public.payment_transactions SET created_at=created_at-interval '${days} days',payment_due_at=payment_due_at-interval '${days} days',
      release_at=release_at-interval '${days} days',reminder_at=reminder_at-interval '${days} days' WHERE id='${id}';
    UPDATE public.coupon_redemptions SET redeemed_at=redeemed_at-interval '${days} days' WHERE transaction_id='${id}';`);
}
export async function job() {
  const { runTransferJob } = await import('@/lib/orders/bank-transfer-service');
  return runTransferJob(db as never, 'transfer-reservations');
}
export async function operate(id: string, input: Record<string, unknown>, apiKeyId?: string) {
  const { operateTransfer } = await import('@/lib/orders/bank-transfer-admin');
  return operateTransfer(db as never, admin, id, input, apiKeyId);
}
export async function markPaid(id: string) {
  const amount = Math.round((await order(id)).amount);
  return operate(id, { action: 'mark-paid', amount, paidAt: new Date(Date.now() - 5000).toISOString() });
}
