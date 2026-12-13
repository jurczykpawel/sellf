/**
 * A buyer with two paid orders of the same product keeps the product (its order bump, its bundle
 * components and the license of the order that stays) after a full refund of either order, through
 * every refund path; only refunding both ends the access. Orders are completed by the real payment
 * completion RPCs, refunds go through the panel refund (issueRefund), the Stripe charge.refunded
 * webhook route and the bank transfer refund. REQUIRES: Supabase running locally.
 * @see src/lib/services/access-revocation.ts
 * @see src/lib/refunds/issue.ts
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (record_transfer_refund)
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Stripe from 'stripe';
import { NextRequest } from 'next/server';
import recordedEvent from '../../fixtures/stripe/charge_refunded_full.json';
import recordedRefunds from '../../fixtures/stripe/refund_list_full.json';
import created from '../../fixtures/stripe/charge_dispute_created_needs_response.json';
import lost from '../../fixtures/stripe/charge_dispute_closed_lost.json';
import won from '../../fixtures/stripe/charge_dispute_closed_won.json';

const h = vi.hoisted(() => ({ charges: new Map<string, unknown>(), signature: '' }));
vi.mock('@/lib/stripe/server', () => ({
  getStripeServer: async () => ({
    charges: { retrieve: async (id: string) => h.charges.get(id) },
    refunds: {
      list: async ({ charge }: { charge?: string }) => ({ data: charge ? (h.charges.get(charge) as { refunds: { data: unknown[] } }).refunds.data : [] }),
      create: async (params: { amount: number; payment_intent: string; metadata: Record<string, string> }) => ({
        id: `re_${randomUUID().replaceAll('-', '')}`, object: 'refund', amount: params.amount, currency: 'pln', status: 'succeeded',
        payment_intent: params.payment_intent, created: Math.floor(Date.now() / 1000), metadata: params.metadata, reason: null,
      }),
    },
    subscriptions: { retrieve: async () => { throw new Error('No subscription in this test'); } },
  }),
  verifyWebhookSignature: async (body: string, signature: string) => new Stripe('sk_test_fixture').webhooks.constructEvent(body, signature, 'whsec_fixture'),
}));
vi.mock('@/lib/stripe/instance-marker', async original => ({
  ...await original<typeof import('@/lib/stripe/instance-marker')>(), stripeInstanceMetadata: async () => ({ sellf_instance: 'w395' }),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'stripe-signature': h.signature }) }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true }));
vi.mock('undici', async original => ({ ...await original<typeof import('undici')>(), fetch: async () => new Response('{}', { status: 200 }) }));

import { createAdminClient } from '@/lib/supabase/admin';
import { issueRefund } from '@/lib/refunds/issue';
import { POST } from '@/app/api/webhooks/stripe/route';
import { deleteAuthUsers, deleteBundleItemsFor } from '../../helpers/db-cleanup';

const db = createAdminClient();
const products: string[] = [], users: string[] = [];
let admin = '';

async function checked<T>({ data, error }: { data: T; error: unknown }): Promise<T> {
  if (error) throw error;
  return data;
}

beforeAll(async () => {
  const user = await checked(await db.auth.admin.createUser({ email: `w395-admin-${randomUUID()}@example.com`, email_confirm: true }));
  admin = user.user!.id; users.push(admin);
  await checked(await db.from('admin_users').insert({ user_id: admin }));
});
afterAll(async () => {
  await db.from('issued_licenses').delete().in('product_id', products);
  await db.from('payment_disputes').delete().in('transaction_id',
    (await db.from('payment_transactions').select('id').in('product_id', products)).data?.map(row => row.id) ?? []);
  await db.from('payment_transactions').delete().in('product_id', products);
  await db.from('order_bumps').delete().in('main_product_id', products);
  await deleteBundleItemsFor(db, products);
  await db.from('admin_users').delete().eq('user_id', admin);
  await deleteAuthUsers(db, users);
  await db.from('products').delete().in('id', products);
});

type Buyer = 'guest' | 'claimed' | 'user';
type Path = 'panel' | 'webhook' | 'transfer';
interface Order { id: string; sessionId: string | null; paymentIntent: string | null; amount: number }
interface Shop { main: string; bump: string; component: string | null; price: number; bumpPrice: number }

async function product(fields: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  await checked(await db.from('products').insert({ id, name: `W395 ${id.slice(0, 8)}`, slug: `w395-${id}`, price: 40, currency: 'PLN', allow_repeat_purchase: true, ...fields }));
  products.push(id);
  return id;
}

/** A product (optionally a bundle of one component, optionally timed) with a paid order bump. */
async function shop(options: { bundle?: boolean; days?: number } = {}): Promise<Shop> {
  const main = await product({ is_bundle: options.bundle === true, auto_grant_duration_days: options.days ?? null });
  const bump = await product({ price: 10 });
  let component: string | null = null;
  if (options.bundle) {
    component = await product();
    await checked(await db.from('bundle_items').insert({ bundle_product_id: main, component_product_id: component }));
  }
  await checked(await db.from('order_bumps').insert({ main_product_id: main, bump_product_id: bump, bump_price: 10, bump_title: 'W395 add-on', is_active: true }));
  return { main, bump, component, price: 40, bumpPrice: 10 };
}

/** The license the fulfilment issues for the order (Stripe: payment intent, bank transfer: order id). */
async function license(s: Shop, email: string, order: Order): Promise<string> {
  const row = await checked(await db.from('issued_licenses').insert({
    seller_id: admin, original_seller_id: admin, product_id: s.main, email, order_id: order.paymentIntent ?? order.id,
    kid: 'kid-w395', license_key: `e30.${randomUUID()}`,
  }).select('id').single());
  return row!.id;
}

/** A paid order of the product with its bump, completed the way checkout completes it. */
async function buy(s: Shop, email: string, userId: string | null, path: Path): Promise<Order> {
  const amount = (s.price + s.bumpPrice) * 100;
  if (path === 'transfer') {
    const tx = await checked(await db.from('payment_transactions').insert({
      product_id: s.main, customer_email: email, user_id: userId, amount, currency: 'PLN', status: 'awaiting_payment',
      payment_provider: 'bank_transfer', pricing_snapshot_version: 1,
    }).select('id').single());
    await checked(await db.from('payment_line_items').insert([
      { transaction_id: tx!.id, product_id: s.main, item_type: 'main_product', quantity: 1, unit_price: s.price, total_price: s.price, currency: 'PLN' },
      { transaction_id: tx!.id, product_id: s.bump, item_type: 'order_bump', quantity: 1, unit_price: s.bumpPrice, total_price: s.bumpPrice, currency: 'PLN' },
    ]));
    const paid = await checked(await db.rpc('complete_offline_order', { p_transaction_id: tx!.id, p_paid_minor: amount }));
    expect(paid).toMatchObject({ success: true });
    return { id: tx!.id, sessionId: null, paymentIntent: null, amount };
  }
  const key = randomUUID().replaceAll('-', '');
  const result = await checked(await db.rpc('process_stripe_payment_completion_with_bump', {
    session_id_param: `cs_w395${key}`, product_id_param: s.main, customer_email_param: email, amount_total: amount,
    currency_param: 'PLN', stripe_payment_intent_id: `pi_w395${key}`, user_id_param: userId ?? undefined, bump_product_ids_param: [s.bump],
  })) as { success: boolean; transaction_id: string };
  expect(result).toMatchObject({ success: true });
  return { id: result.transaction_id, sessionId: `cs_w395${key}`, paymentIntent: `pi_w395${key}`, amount };
}

/** charge.refunded as Stripe delivers it (recorded payload), for this order's payment. */
async function deliverChargeRefunded(order: Order): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  const chargeId = `ch_w395${randomUUID().replaceAll('-', '')}`;
  const refund = { ...recordedRefunds.data[0], id: `re_w395${randomUUID().replaceAll('-', '')}`, charge: chargeId,
    payment_intent: order.paymentIntent, amount: order.amount, created: now - 5, metadata: {} };
  const charge = { ...recordedEvent.data.object, id: chargeId, payment_intent: order.paymentIntent, amount: order.amount,
    amount_captured: order.amount, amount_refunded: order.amount, refunded: true, refunds: { object: 'list', data: [refund], has_more: false } };
  h.charges.set(chargeId, charge);
  const body = JSON.stringify({ ...recordedEvent, id: `evt_w395${randomUUID().replaceAll('-', '')}`, created: now, data: { ...recordedEvent.data, object: charge } });
  h.signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret: 'whsec_fixture' });
  return POST(new NextRequest('http://localhost/api/webhooks/stripe', { method: 'POST', body }));
}

/** A full refund of the order through the given path. */
async function refund(order: Order, path: Path): Promise<void> {
  if (path === 'webhook') {
    const response = await deliverChargeRefunded(order);
    expect(response.status, await response.clone().text()).toBe(200);
  } else {
    const result = await issueRefund({
      db, transactionId: order.id, source: 'admin', adminId: admin, actor: { type: 'user', id: admin },
      bankTransferSent: path === 'transfer',
    });
    expect(result).toMatchObject({ ok: true, method: path === 'transfer' ? 'bank_transfer' : 'stripe' });
    expect(result.ok && result.accessRevocationFailed).toBe(false);
  }
  expect(await checked(await db.from('payment_transactions').select('status').eq('id', order.id).single())).toEqual({ status: 'refunded' });
}

async function newUser(email: string): Promise<string> {
  const user = await checked(await db.auth.admin.createUser({ email, email_confirm: true }));
  users.push(user.user!.id);
  return user.user!.id;
}

async function claim(userId: string): Promise<void> {
  expect(await checked(await db.rpc('claim_guest_purchases_for_user', { p_user_id: userId }))).toMatchObject({ success: true });
}

/** Products the user can open now (expired rows excluded), sorted. */
async function accessTo(userId: string, ids: string[]): Promise<string[]> {
  const rows = await checked(await db.from('user_product_access').select('product_id,access_expires_at').eq('user_id', userId).in('product_id', ids));
  return rows!.filter(row => !row.access_expires_at || new Date(row.access_expires_at) > new Date()).map(row => row.product_id!).sort();
}

async function revoked(licenseId: string): Promise<boolean> {
  return (await checked(await db.from('issued_licenses').select('revoked_at').eq('id', licenseId).single()))!.revoked_at !== null;
}

/** What the buyer holds after the refunds so far: a guest is asked after registering (then claimed). */
async function holdings(s: Shop, buyer: Buyer, email: string, userId: string | null): Promise<string[]> {
  const ids = [s.main, s.bump, ...(s.component ? [s.component] : [])];
  if (buyer !== 'guest') return accessTo(userId!, ids);
  // The guest registers only for the check: a disposable copy of the remaining claimable state is not
  // possible, so the check runs once per test, at its end.
  const registered = await newUser(email);
  await claim(registered);
  return accessTo(registered, ids);
}

async function twoOrders(s: Shop, buyer: Buyer, path: Path) {
  const email = `w395-${buyer}-${randomUUID()}@example.com`;
  const userId = buyer === 'user' ? await newUser(email) : null;
  const orders = [await buy(s, email, userId, path), await buy(s, email, userId, path)];
  const licenses = [await license(s, email, orders[0]), await license(s, email, orders[1])];
  let owner = userId;
  if (buyer === 'claimed') { owner = await newUser(email); await claim(owner); }
  return { email, owner, orders, licenses };
}

const matrix = (['guest', 'claimed', 'user'] as const).flatMap(buyer =>
  (['panel', 'webhook', 'transfer'] as const).flatMap(path => ([0, 1] as const).map(refunded => ({ buyer, path, refunded }))));

describe('refund of one of two paid orders of the same product @J34', () => {
  it.each(matrix)('$buyer, $path: refunding order #$refunded keeps the product, the bump and the other license', async ({ buyer, path, refunded }) => {
    const s = await shop();
    const { email, owner, orders, licenses } = await twoOrders(s, buyer, path);
    const kept = 1 - refunded;

    await refund(orders[refunded], path);
    expect(await revoked(licenses[refunded])).toBe(true);
    expect(await revoked(licenses[kept])).toBe(false);
    if (buyer === 'guest') {
      expect(await checked(await db.from('guest_purchases').select('transaction_id').eq('customer_email', email)))
        .toEqual([{ transaction_id: orders[kept].id }]);
      expect(await holdings(s, buyer, email, owner)).toEqual([s.main, s.bump].sort());
      return;
    }
    expect(await holdings(s, buyer, email, owner)).toEqual([s.main, s.bump].sort());

    await refund(orders[kept], path);
    expect(await revoked(licenses[kept])).toBe(true);
    expect(await holdings(s, buyer, email, owner)).toEqual([]);
  });

  it.each(['panel', 'webhook', 'transfer'] as const)('guest, %s: refunding both orders before registering leaves nothing to claim', async path => {
    const s = await shop();
    const { email, owner, orders } = await twoOrders(s, 'guest', path);
    await refund(orders[1], path);
    await refund(orders[0], path);
    expect(await checked(await db.from('guest_purchases').select('id').eq('customer_email', email))).toEqual([]);
    expect(await holdings(s, 'guest', email, owner)).toEqual([]);
  });

  it.each(([['claimed', 0], ['claimed', 1], ['user', 0], ['user', 1]] as const))('bundle, %s: refunding order #%i keeps the bundle and its component', async (buyer, refunded) => {
    const s = await shop({ bundle: true });
    const { email, owner, orders } = await twoOrders(s, buyer, 'panel');
    await refund(orders[refunded], 'panel');
    expect(await holdings(s, buyer, email, owner)).toEqual([s.main, s.bump, s.component!].sort());
    await refund(orders[1 - refunded], 'panel');
    expect(await holdings(s, buyer, email, owner)).toEqual([]);
  });
});

/** The access row of the product: its deadline (null = permanent). */
async function deadline(userId: string, productId: string): Promise<string | null | undefined> {
  const row = await checked(await db.from('user_product_access').select('access_expires_at').eq('user_id', userId).eq('product_id', productId).maybeSingle());
  return row ? row.access_expires_at : undefined;
}

/** The term the order itself gives the buyer (what remains when the other order is refunded). */
async function orderTerm(order: Order, userId: string, productId: string): Promise<string | null> {
  const row = await checked(await db.from('payment_transactions').select('access_terms').eq('id', order.id).single());
  return ((row!.access_terms as Record<string, { expiresAt: string | null }>)[`${userId}:${productId}`]).expiresAt;
}

const sameInstant = (a: string | null | undefined, b: string | null | undefined) => a && b ? new Date(a).getTime() === new Date(b).getTime() : a === b;

describe('two paid orders of a product with a limited access period @J34', () => {
  it.each(([['user', 0], ['user', 1], ['claimed', 0], ['claimed', 1]] as const))('%s: refunding order #%i leaves the term of the order that stays', async (buyer, refunded) => {
    const s = await shop({ days: 30 });
    const { owner, orders } = await twoOrders(s, buyer, 'panel');
    const kept = 1 - refunded;
    const stacked = await deadline(owner!, s.main);
    const keptTerm = await orderTerm(orders[kept], owner!, s.main);
    expect(new Date(stacked!).getTime()).toBeGreaterThan(new Date(keptTerm!).getTime() + 29 * 86400000);

    await refund(orders[refunded], 'panel');
    expect(sameInstant(await deadline(owner!, s.main), keptTerm)).toBe(true);
    expect(await accessTo(owner!, [s.main, s.bump])).toEqual([s.main, s.bump].sort());
  });

  it.each([0, 1] as const)('user who bought again after the first period ended: refunding order #%i', async refunded => {
    const s = await shop({ days: 30 });
    const email = `w395-expired-${randomUUID()}@example.com`;
    const owner = await newUser(email);
    const first = await buy(s, email, owner, 'panel');
    // The first period ended: bought 40 days ago, access over 10 days ago.
    const ended = new Date(Date.now() - 10 * 86400000).toISOString(), started = new Date(Date.now() - 40 * 86400000).toISOString();
    const terms = (await checked(await db.from('payment_transactions').select('access_terms').eq('id', first.id).single()))!.access_terms as Record<string, Record<string, unknown>>;
    const key = `${owner}:${s.main}`;
    terms[key] = { ...terms[key], grantedAt: started, expiresAt: ended, grantExpiresAt: ended };
    await checked(await db.from('payment_transactions').update({ access_terms: terms as never, created_at: started }).eq('id', first.id));
    await checked(await db.from('user_product_access').update({ access_granted_at: started, access_expires_at: ended }).eq('user_id', owner).eq('product_id', s.main));
    const second = await buy(s, email, owner, 'panel');
    const secondTerm = await orderTerm(second, owner, s.main);

    await refund([first, second][refunded], 'panel');
    if (refunded === 0) expect(sameInstant(await deadline(owner, s.main), secondTerm)).toBe(true);
    else expect(await accessTo(owner, [s.main])).toEqual([]);
  });

  it.each([0, 1] as const)('user with one card order and one bank transfer order: refunding order #%i keeps the other', async refunded => {
    const s = await shop();
    const email = `w395-mixed-${randomUUID()}@example.com`;
    const owner = await newUser(email);
    const orders = [await buy(s, email, owner, 'panel'), await buy(s, email, owner, 'transfer')];
    const paths: Path[] = ['panel', 'transfer'];
    await refund(orders[refunded], paths[refunded]);
    expect(await accessTo(owner, [s.main, s.bump])).toEqual([s.main, s.bump].sort());
    await refund(orders[1 - refunded], paths[1 - refunded]);
    expect(await accessTo(owner, [s.main, s.bump])).toEqual([]);
  });
});

/** A Stripe dispute of the order, recorded the way the dispute webhook records it. */
async function dispute(order: Order, id: string, record: typeof created | typeof lost | typeof won, closed: boolean) {
  const d = record.data.object;
  return checked(await db.rpc('apply_payment_dispute', { p_transaction_id: order.id, p_dispute_id: id, p_status: d.status, p_closed: closed,
    p_reason: d.reason, p_amount: order.amount, p_currency: d.currency, p_created: new Date(d.created * 1000).toISOString() }));
}

describe('dispute of one of two paid orders of the same product @J38', () => {
  it.each((['guest', 'claimed', 'user'] as const).flatMap(buyer => ([0, 1] as const).map(disputed => ({ buyer, disputed }))))(
    '$buyer: a dispute of order #$disputed, opened and lost, keeps the product from the other order', async ({ buyer, disputed }) => {
      const s = await shop({ bundle: true });
      const { email, owner, orders, licenses } = await twoOrders(s, buyer, 'panel');
      const kept = 1 - disputed, id = `dp_w395${randomUUID().replaceAll('-', '')}`;
      const all = [s.main, s.bump, s.component!].sort();

      expect(await dispute(orders[disputed], id, created, false)).toMatchObject({ dispute: { accessRevoked: false } });
      expect(await revoked(licenses[disputed])).toBe(true);
      expect(await revoked(licenses[kept])).toBe(false);
      if (buyer !== 'guest') expect(await accessTo(owner!, all)).toEqual(all);
      expect(await dispute(orders[disputed], id, lost, true)).toMatchObject({ dispute: { accessRevoked: false } });
      expect(await revoked(licenses[kept])).toBe(false);
      expect(await holdings(s, buyer, email, owner)).toEqual(all);
      if (buyer === 'guest') return;

      await refund(orders[kept], 'panel');
      expect(await accessTo(owner!, all)).toEqual([]);
    });

  it.each([0, 1] as const)('user: refunding the other order during a dispute of order #%i suspends the product until the dispute is won', async disputed => {
    const s = await shop({ days: 30 });
    const { owner, orders } = await twoOrders(s, 'user', 'panel');
    const stacked = await deadline(owner!, s.main), id = `dp_w395${randomUUID().replaceAll('-', '')}`;
    await dispute(orders[disputed], id, created, false);
    expect(await accessTo(owner!, [s.main])).toEqual([s.main]);
    await refund(orders[1 - disputed], 'panel');
    expect(await accessTo(owner!, [s.main])).toEqual([]);
    await dispute(orders[disputed], id, won, true);
    expect(await accessTo(owner!, [s.main])).toEqual([s.main]);
    expect(new Date((await deadline(owner!, s.main))!).getTime()).toBeLessThanOrEqual(new Date(stacked!).getTime());
  });

  it.each(['guest', 'user'] as const)('%s with a single order: the dispute suspends the product and reports it revoked', async buyer => {
    const s = await shop();
    const email = `w395-single-${randomUUID()}@example.com`;
    const owner = buyer === 'user' ? await newUser(email) : null;
    const order = await buy(s, email, owner, 'panel');
    const id = `dp_w395${randomUUID().replaceAll('-', '')}`;
    expect(await dispute(order, id, created, false)).toMatchObject({ dispute: { accessRevoked: true } });
    expect(await dispute(order, id, lost, true)).toMatchObject({ dispute: { accessRevoked: true } });
    expect(await holdings(s, buyer, email, owner)).toEqual([]);
  });

  it('user with an administrator grant: a lost dispute of the paid order keeps the granted product', async () => {
    const s = await shop();
    const email = `w395-granted-${randomUUID()}@example.com`;
    const owner = await newUser(email);
    await checked(await db.rpc('grant_product_access_service_role', { user_id_param: owner, product_id_param: s.main }));
    const order = await buy(s, email, owner, 'panel');
    const id = `dp_w395${randomUUID().replaceAll('-', '')}`;
    await dispute(order, id, created, false);
    await dispute(order, id, lost, true);
    expect(await accessTo(owner, [s.main, s.bump])).toEqual([s.main]);
  });
});

const outcomes = (['won', 'lost'] as const).flatMap(first => (['won', 'lost'] as const).map(second => [first, second] as const));
const bothDisputed = (['claimed', 'user'] as const).flatMap(buyer => ([0, 1] as const).flatMap(openedFirst =>
  ([0, 1] as const).flatMap(decidedFirst => outcomes.map(([first, second]) => ({ buyer, openedFirst, decidedFirst, first, second })))));

describe('disputes of both paid orders of the same product @J38', () => {
  it.each(bothDisputed)('$buyer: opened #$openedFirst first, #$decidedFirst decided first ($first, then $second)', async ({ buyer, openedFirst, decidedFirst, first, second }) => {
    const s = await shop();
    const { owner, orders, licenses } = await twoOrders(s, buyer, 'panel');
    const ids = [`dp_w395${randomUUID().replaceAll('-', '')}`, `dp_w395${randomUUID().replaceAll('-', '')}`];
    const paid = [s.main, s.bump].sort();
    await dispute(orders[openedFirst], ids[openedFirst], created, false);
    await dispute(orders[1 - openedFirst], ids[1 - openedFirst], created, false);
    expect(await accessTo(owner!, paid)).toEqual([]);
    expect([await revoked(licenses[0]), await revoked(licenses[1])]).toEqual([true, true]);

    const decide = (index: number, outcome: 'won' | 'lost') => dispute(orders[index], ids[index], outcome === 'won' ? won : lost, true);
    const firstResult = await decide(decidedFirst, first) as { dispute: { accessRestored: boolean } };
    expect(firstResult.dispute.accessRestored).toBe(first === 'won');
    expect(await accessTo(owner!, paid)).toEqual(first === 'won' ? paid : []);
    await decide(1 - decidedFirst, second);
    expect(await accessTo(owner!, paid)).toEqual(first === 'won' || second === 'won' ? paid : []);
    expect(await revoked(licenses[decidedFirst])).toBe(first === 'lost');
    expect(await revoked(licenses[1 - decidedFirst])).toBe(second === 'lost');
  });
});


describe('guest dispute with an earlier order of the same e-mail @J38', () => {
  const guestRows = async (order: Order) => checked(await db.from('guest_purchases').select('id').eq('transaction_id', order.id));
  const newId = () => `dp_w395${randomUUID().replaceAll('-', '')}`;

  it.each(['panel', 'webhook'] as const)('an earlier order refunded in full (%s): the dispute of the new order suspends the product', async path => {
    const s = await shop();
    const email = `w395-guest-refunded-${randomUUID()}@example.com`;
    await refund(await buy(s, email, null, 'panel'), path);
    const order = await buy(s, email, null, 'panel'), id = newId();
    expect(await dispute(order, id, created, false)).toMatchObject({ dispute: { accessRevoked: true } });
    expect(await guestRows(order)).toEqual([]);
    expect(await dispute(order, id, lost, true)).toMatchObject({ dispute: { accessRevoked: true } });
    expect(await holdings(s, 'guest', email, null)).toEqual([]);
  });

  it.each(['refunded', 'cancelled', 'disputed'] as const)('an earlier order left as a guest purchase but %s: the dispute of the new order reports the product revoked', async status => {
    const s = await shop();
    const email = `w395-guest-stale-${randomUUID()}@example.com`;
    const earlier = await buy(s, email, null, 'panel');
    await checked(await db.from('payment_transactions').update({ status, refunded_amount: status === 'refunded' ? earlier.amount : 0 }).eq('id', earlier.id).select('id'));
    const order = await buy(s, email, null, 'panel'), id = newId();
    expect(await dispute(order, id, created, false)).toMatchObject({ dispute: { accessRevoked: true } });
    expect(await dispute(order, id, lost, true)).toMatchObject({ dispute: { accessRevoked: true } });
  });

  it('an earlier order refunded in part: the product stays and the dispute reports it kept', async () => {
    const s = await shop();
    const email = `w395-guest-partial-${randomUUID()}@example.com`;
    const earlier = await buy(s, email, null, 'panel');
    await checked(await db.from('payment_transactions').update({ status: 'partially_refunded', refunded_amount: 100 }).eq('id', earlier.id).select('id'));
    const order = await buy(s, email, null, 'panel'), id = newId();
    expect(await dispute(order, id, created, false)).toMatchObject({ dispute: { accessRevoked: false } });
    expect(await guestRows(order)).toEqual([]);
    expect(await dispute(order, id, lost, true)).toMatchObject({ dispute: { accessRevoked: false } });
    expect(await holdings(s, 'guest', email, null)).toEqual([s.main, s.bump].sort());
  });

  it('an earlier order whose dispute was won: a dispute of the next order keeps the product from the earlier one', async () => {
    const s = await shop();
    const email = `w395-guest-won-${randomUUID()}@example.com`;
    const earlier = await buy(s, email, null, 'panel'), first = newId();
    expect(await dispute(earlier, first, created, false)).toMatchObject({ dispute: { accessRevoked: true } });
    expect(await dispute(earlier, first, won, true)).toMatchObject({ dispute: { accessRevoked: false, accessRestored: true } });
    const order = await buy(s, email, null, 'panel'), id = newId();
    expect(await dispute(order, id, created, false)).toMatchObject({ dispute: { accessRevoked: false } });
    expect(await guestRows(order)).toEqual([]);
    expect(await dispute(order, id, lost, true)).toMatchObject({ dispute: { accessRevoked: false } });
    expect(await holdings(s, 'guest', email, null)).toEqual([s.main, s.bump].sort());
  });
});
