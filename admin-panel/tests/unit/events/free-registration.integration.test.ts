/** Registration for a free event date: one transaction for order, seat and access. */
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const session_ = vi.hoisted(() => ({ client: null as unknown }));
const mail = vi.hoisted(() => ({ fulfill: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session_.client }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<object>(), checkRateLimit: vi.fn(async () => true) }));
vi.mock('@/lib/services/fulfill-paid-order', () => ({ fulfillPaidOrder: mail.fulfill }));
vi.mock('@/lib/auth/magic-link/request', () => ({ sendTrustedMagicLink: mail.send }));

import { claimEventRegistration, saveEventRegistration } from '@/lib/services/free-event-order';
import { claimPendingFreeGrants } from '@/lib/services/pending-free-grants';
import { POST as grantAccess } from '@/app/api/public/products/[slug]/grant-access/route';

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const users: string[] = []; const products: string[] = []; const coupons: string[] = [];
let product: { id: string; slug: string }; let session: string; let tier: string;

async function checked<T>(r: { data: T; error: unknown }): Promise<NonNullable<T>> { if (r.error) throw r.error; return r.data!; }
async function buyer() {
  const email = `free-event-${crypto.randomUUID()}@example.com`;
  const created = await checked(await db.auth.admin.createUser({ email, password: 'Password123!', email_confirm: true }));
  users.push(created.user!.id);
  const client = createClient(process.env.SUPABASE_URL!, anonKey, options);
  await checked(await client.auth.signInWithPassword({ email, password: 'Password123!' }));
  return { id: created.user!.id, email, client };
}
const registration = () => ({ sessionId: session, quantity: 1, bumpProductIds: [], moduleValues: {}, locale: 'pl' as const });
const save = (email: string, couponCode?: string) => saveEventRegistration(db as never,
  { email, slug: product.slug, registration: registration(), ip: crypto.randomUUID(), couponCode });
async function saved(email: string, couponCode?: string) {
  const result = await save(email, couponCode);
  if (!result.ok) throw new Error(result.error);
  return result.requestId;
}
const claim = (who: { id: string; email: string }, requestId?: string) =>
  claimEventRegistration(db as never, { userId: who.id, email: who.email, productId: product.id, requestId });
const orders = async () => checked(await db.from('payment_transactions').select('id,status,amount,payment_provider,customer_email').eq('product_id', product.id));
const seats = async () => checked(await db.from('seat_reservations').select('status,quantity').eq('session_id', session).neq('status', 'released'));
const access = async (userId: string) => checked(await db.from('user_product_access').select('id').eq('user_id', userId).eq('product_id', product.id));
const price = async (value: number) => checked(await db.from('product_price_tiers').update({ price: value }).eq('id', tier));

beforeEach(async () => {
  vi.clearAllMocks();
  product = await checked(await db.from('products').insert({ name: 'Free workshop', slug: `free-event-${crypto.randomUUID()}`,
    price: 99, currency: 'PLN', is_active: true, event_mode: true, allow_repeat_purchase: true, vat_exempt: true }).select('id,slug').single());
  products.push(product.id);
  session = (await checked(await db.from('product_sessions').insert({ product_id: product.id, starts_at: '2099-06-01T12:00:00Z', capacity: 1 }).select('id').single())).id;
  tier = (await checked(await db.from('product_price_tiers').insert({ session_id: session, price: 0, sort: 0 }).select('id').single())).id;
});
afterAll(async () => {
  for (const id of products) {
    await db.from('payment_transactions').delete().eq('product_id', id);
    await db.from('free_grant_contexts').delete().eq('product_id', id);
    await db.from('product_sessions').delete().eq('product_id', id);
    await db.from('products').delete().eq('id', id);
  }
  for (const id of coupons) await db.from('coupons').delete().eq('id', id);
  for (const id of users) await db.auth.admin.deleteUser(id);
});

describe('free event registration', () => {
  it('takes no seat when the request is saved, and places a completed order of 0 when it is claimed', async () => {
    const who = await buyer();
    const requestId = await saved(who.email);
    expect(await seats()).toEqual([]);
    expect(await claim(who, requestId)).toMatchObject({ ok: true, already: false });
    expect(await orders()).toMatchObject([{ status: 'completed', amount: 0, payment_provider: 'free' }]);
    expect(await seats()).toEqual([{ status: 'confirmed', quantity: 1 }]);
    expect(await access(who.id)).toHaveLength(1);
    expect(mail.fulfill).toHaveBeenCalledWith(expect.objectContaining({ provider: { kind: 'free' }, amount: 0 }));
    expect(mail.send).toHaveBeenCalledOnce();
  });
  it('two claims of one link make one order and one seat', async () => {
    const who = await buyer();
    const requestId = await saved(who.email);
    const results = await Promise.all([claim(who, requestId), claim(who, requestId)]);
    expect(results.every(result => result.ok)).toBe(true);
    expect(await claim(who, requestId)).toMatchObject({ ok: true, already: true });
    expect(await orders()).toHaveLength(1);
    expect(await seats()).toHaveLength(1);
  });
  it('gives the last seat to one of two buyers', async () => {
    const [a, b] = [await buyer(), await buyer()];
    const [first, second] = [await saved(a.email), await saved(b.email)];
    const results = await Promise.all([claim(a, first), claim(b, second)]);
    expect(results.filter(result => result.ok)).toHaveLength(1);
    expect(results.find(result => !result.ok)).toMatchObject({ error: 'sold_out' });
    expect(await orders()).toHaveLength(1);
  });
  it('registers with a full-discount code and redeems it', async () => {
    await price(47);
    const code = `FREE${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const coupon = await checked(await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 100 }).select('id').single());
    coupons.push(coupon.id);
    expect(await save((await buyer()).email)).toMatchObject({ ok: false, error: 'event_price_changed' });
    const who = await buyer();
    expect(await claim(who, await saved(who.email, code))).toMatchObject({ ok: true });
    expect(await orders()).toMatchObject([{ amount: 0, payment_provider: 'free' }]);
    expect(await checked(await db.from('coupon_redemptions').select('id').eq('coupon_id', coupon.id))).toHaveLength(1);
  });
  it('places nothing once the date stops being free', async () => {
    const who = await buyer();
    const requestId = await saved(who.email);
    await price(47);
    expect(await claim(who, requestId)).toMatchObject({ ok: false, error: 'event_price_changed' });
    expect(await orders()).toEqual([]);
  });
  it('claims the saved registration on a later sign-in', async () => {
    const who = await buyer();
    await saved(who.email);
    const user = (await checked(await who.client.auth.getUser())).user!;
    expect(await claimPendingFreeGrants({ userClient: who.client, user })).toBe(1);
    expect(await seats()).toHaveLength(1);
  });
  it('registers a signed-in buyer through the access route', async () => {
    const who = await buyer();
    session_.client = who.client;
    const response = await grantAccess(new NextRequest(`http://localhost/api/public/products/${product.slug}/grant-access`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ eventOrder: registration() }) }),
    { params: Promise.resolve({ slug: product.slug }) });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await orders()).toMatchObject([{ status: 'completed', amount: 0 }]);
  });
  it('cancelling the registration releases the seat and the access', async () => {
    const who = await buyer();
    const result = await claim(who, await saved(who.email));
    if (!result.ok) throw new Error(result.error);
    const admin = await buyer();
    expect((await db.rpc('cancel_free_order', { p_transaction_id: result.transactionId, p_admin_id: who.id })).error?.code).toBe('42501');
    await checked(await db.from('admin_users').insert({ user_id: admin.id }).select('id'));
    expect(await checked(await db.rpc('cancel_free_order', { p_transaction_id: result.transactionId, p_admin_id: admin.id }))).toBe(true);
    await db.from('admin_users').delete().eq('user_id', admin.id);
    expect(await orders()).toMatchObject([{ status: 'cancelled' }]);
    expect(await seats()).toEqual([]);
    expect(await access(who.id)).toEqual([]);
  });
  it('keeps every other order above zero, and the new functions to the server', async () => {
    const line = { product_id: product.id, item_type: 'main_product', product_name: 'Workshop', quantity: 1, unit_price: 0,
      total_price: 0, discounted_total: 0, currency: 'PLN', session_id: session };
    const paid = await db.rpc('place_order', { p_order: { product_id: product.id, currency: 'PLN', customer_email: 'zero@example.com',
      session_id: `cs_test_${crypto.randomUUID().replaceAll('-', '')}` }, p_lines: [line] });
    expect(paid.error?.message).toContain('payment_transactions_amount_check');
    const anon = createClient(process.env.SUPABASE_URL!, anonKey, options);
    const call = await anon.rpc('place_free_event_order', { p_context_id: crypto.randomUUID(), p_user_id: crypto.randomUUID(), p_order: {}, p_lines: [] });
    expect(call.error?.code).toBe('42501');
  });
});
