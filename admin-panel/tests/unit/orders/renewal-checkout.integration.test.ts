/** A confirmed buyer, the real checkout and settlement RPCs and recorded Stripe shapes. */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as create } from '@/app/api/create-payment-intent/route';
import { POST as confirm } from '@/app/api/update-payment-metadata/route';
import { POST as webhook } from '@/app/api/webhooks/stripe/route';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import * as placement from '@/lib/orders/place-order';
import { verifyPaymentIntent, verifyPaymentSession } from '@/lib/payment/verify-payment';
import { verifyCheckoutBinding } from '@/lib/security/checkout-binding';
import { ProductValidationService } from '@/lib/services/product-validation';
import { createAdminClient } from '@/lib/supabase/admin';
import type { User } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import checkout from '../../fixtures/stripe/checkout_completed_receiver.json';
import intent from '../../fixtures/stripe/dispute_payment_intent_won.json';
import opened from '../../fixtures/stripe/charge_dispute_created_needs_response.json';
import won from '../../fixtures/stripe/charge_dispute_closed_won.json';
import lost from '../../fixtures/stripe/charge_dispute_closed_lost.json';
import refunded from '../../fixtures/stripe/charge_refunded_full.json';
import * as expiration from '@/lib/stripe/checkout-expiration';
import { getTestDatabaseContainer } from '../../helpers/database-container';
import { execFileSync } from 'node:child_process';

const db = createAdminClient();
const sessions = new Map<string, Stripe.Checkout.Session>();
let user: User | null, buyer: User, seller: User, productId: string, accessId: string;
let settings: { id: string; managed_payments_enabled: boolean };
const day = 86400000;
const ago = (days: number) => new Date(Date.now() - days * day).toISOString();
const renewal = { shown_unit_price: 49, currency: 'PLN', shown_days: 14, access_version: 1 };
const pair = (body: {clientSecret: string; bindingToken: string}) => ({ clientSecret: body.clientSecret, bindingToken: body.bindingToken });
const created = vi.fn(async () => {});
const stripe = { checkout: { sessions: {
  create: async (params: Stripe.Checkout.SessionCreateParams) => {
    const id = 'cs_test_' + crypto.randomUUID().replaceAll('-', '');
    const amount = params.line_items![0].price_data!.unit_amount;
    const session = { ...params, amount_total: amount, amount_subtotal: amount, currency: 'pln',
      id, status: 'open', payment_status: 'unpaid', client_secret: id + '_secret_x', livemode: false,
      expires_at: params.expires_at ?? Math.floor(Date.now()/1000) + 86400 } as Stripe.Checkout.Session;
    sessions.set(id, session);
    await created();
    return session;
  },
  retrieve: async (id: string) => sessions.get(id)
    ?? Promise.reject(Object.assign(new Error('No such checkout.session'), { code: 'resource_missing' })),
  expire: async (id: string) => { sessions.get(id)!.status = 'expired'; return sessions.get(id); },
  list: vi.fn(async () => ({ data: [...sessions.values()] })), listLineItems: async () => ({ data: [] }), update: vi.fn(),
} }, paymentIntents: { retrieve: vi.fn() }, charges: { retrieve: vi.fn() }, refunds: { list: async () => ({ data: [] }) }, disputes: { list: async () => ({ data: [] }) } };

vi.mock('@/lib/supabase/server', async original => ({ ...await original<typeof import('@/lib/supabase/server')>(), createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'stripe-signature': 't=1,v1=test' }) }));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: (fn: unknown) => fn, unstable_noStore: vi.fn() }));
vi.mock('@/lib/stripe/server', () => ({ verifyWebhookSignature: JSON.parse, getStripeServer: async () => stripe }));
vi.mock('@/lib/rate-limiting', async original => ({ ...await original<typeof import('@/lib/rate-limiting')>(),
  checkRateLimit: async () => true, checkRateLimitForIdentifier: async () => true, getRateLimitIdentifier: async () => productId }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: async () => ({
  tax_mode: 'local', automatic_tax: { enabled: false }, tax_id_collection: { enabled: false }, billing_address_collection: 'auto',
  expires_hours: 24, collect_terms_of_service: false, paymentMethodMode: 'automatic', payment_method_types: ['card'],
}) }));

const request = (path: string, body: object) => new NextRequest('http://localhost/api/' + path,
  { method: 'POST', headers: { 'content-type': 'application/json', origin: process.env.SITE_URL! }, body: JSON.stringify(body) });
async function open(extra: object = {}) {
  const response = await create(request('create-payment-intent', { productId, renewal, ...extra }));
  return { status: response.status, body: await response.json() };
}
async function submit(body: Parameters<typeof pair>[0]) {
  const response = await confirm(request('update-payment-metadata', { ...pair(body), productId, termsAccepted: true }));
  return { status: response.status, body: await response.json() };
}
async function edit(fields: object) {
  await db.from('products').update(fields).eq('id', productId).throwOnError();
}
const managed = () => edit({ sales_mode: 'managed', stripe_tax_code: 'txcd_20060158' });
const access = async () => (await db.from('user_product_access').select('*').eq('id', accessId).maybeSingle().throwOnError()).data;
const order = async (id: string) => (await db.from('payment_transactions').select('*,payment_line_items(*)').eq('session_id', id).single().throwOnError()).data;
const account = async () => (await db.auth.admin.createUser({ email: crypto.randomUUID() + '@example.com', email_confirm: true })).data.user!;
const revoke = async () => { await db.from('user_product_access').delete().eq('id', accessId).throwOnError(); };
async function grant(source = 'manual') {
  await db.from('user_product_access').insert({ id: accessId, user_id: buyer.id, product_id: productId,
    grant_source: source, access_granted_at: ago(31), access_expires_at: ago(1) }).throwOnError();
}
async function previousOrder(unpaid = false) {
  const term = { grantedAt: ago(31), expiresAt: ago(1), own: true, grantVersion: 1, grantExpiresAt: ago(1), accessId };
  return (await db.from('payment_transactions').insert({ product_id: productId, user_id: buyer.id, customer_email: buyer.email!,
    currency: 'PLN', amount: 7900, session_id: unpaid ? null : 'cs_' + crypto.randomUUID().replaceAll('-', ''), pricing_snapshot_version: 1, status: unpaid ? 'awaiting_payment' : 'completed',
    metadata: { access_on_placement: unpaid }, payment_provider: unpaid ? 'bank_transfer' : 'stripe', access_terms: { [buyer.id + ':' + productId]: term } }).select('id').single().throwOnError()).data.id;
}
async function dispute(id: string, event: typeof opened | typeof won | typeof lost) {
  const d = event.data.object;
  await db.rpc('apply_payment_dispute', { p_transaction_id: id, p_dispute_id: 'du_' + id, p_status: d.status,
    p_closed: event !== opened, p_reason: d.reason, p_amount: d.amount, p_currency: d.currency,
    p_created: new Date(d.created * 1000).toISOString() }).throwOnError();
}
function pay(id: string) {
  const session = sessions.get(id)!;
  const pi = { ...intent, id: 'pi_' + id.slice(8), status: 'succeeded', metadata: session.metadata,
    amount: session.amount_total, amount_received: session.amount_total, currency: 'pln', receipt_email: buyer.email };
  stripe.paymentIntents.retrieve.mockResolvedValue(pi);
  Object.assign(session, { ...checkout.data.object, ...session, status: 'complete', payment_status: 'paid',
    payment_intent: pi.id, customer_details: { email: buyer.email, address: { country: 'PL' } } });
  return async () => (await webhook(request('webhooks/stripe', { ...checkout, id: crypto.randomUUID(), data: { object: session } }))).status;
}

beforeEach(async () => {
  vi.stubEnv('SITE_URL', 'http://localhost');
  vi.stubEnv('DISPOSABLE_EMAIL_WHITELIST', 'example.com');
  vi.stubEnv('E2E_MODE', 'true');
  vi.spyOn(ProductValidationService, 'validateEmail').mockResolvedValue(true);
  user = buyer = await account();
  seller = await account();
  settings = (await db.from('shop_config').select('id,managed_payments_enabled').single().throwOnError()).data;
  await db.from('shop_config').update({ managed_payments_enabled: true }).eq('id', settings.id).throwOnError();
  productId = crypto.randomUUID();
  accessId = crypto.randomUUID();
  await db.from('products').insert({ id: productId, seller_id: seller.id, slug: 'course-' + productId, name: 'Course',
    is_active: true, price: 79, currency: 'PLN', vat_exempt: true, price_includes_vat: true, auto_grant_duration_days: 30,
    renewal_enabled: true, renewal_price: 49, renewal_duration_days: 14, renewal_after_sale: true, available_until: ago(1) }).throwOnError();
  await grant();
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  await db.from('shop_config').update({ managed_payments_enabled: settings.managed_payments_enabled }).eq('id', settings.id).throwOnError();
  for (const session of sessions.values()) {
    if (session.payment_intent) await db.from('admin_actions').delete().eq('target_id', String(session.payment_intent));
  }
  sessions.clear();
  for (const table of ['issued_licenses','coupon_reservations','user_product_access','payment_transactions','products'] as const) {
    await db.from(table).delete().eq(table === 'products' ? 'id' : 'product_id', productId).throwOnError();
  }
  await db.from('seller_license_keys').delete().eq('seller_id', seller.id).throwOnError();
  await db.auth.admin.deleteUser(buyer.id);
  await db.auth.admin.deleteUser(seller.id);
});

it.each([{ couponCode: '' }, { bumpProductIds: [] }, { bumpProductId: null }, { customAmount: 49 }, { currency: 'USD' },
  { quantity: 2 }, { repurchase: false }, { renewal: null }, { renewal: { ...renewal, access_id: 'other' } }])('refuses %j', async extra => {
  expect((await open(extra)).status).toBe(400);
  expect(sessions.size).toBe(0);
});

it('requires a confirmed session and its own expired access', async () => {
  user = null;
  expect((await open()).status).toBe(401);
  user = seller;
  expect(await open({ email: buyer.email, userId: buyer.id })).toMatchObject({ status: 403, body: { code: 'renewal_unavailable', reason: 'no_access' } });
  expect(sessions.size).toBe(0);
});

it.each(['active','unavailable','disabled','sale_ended','free_available','payment_pending','no_source','disputed'])('returns %s from the offer', async reason => {
  if (reason === 'active') await db.from('user_product_access').update({ access_expires_at: ago(-1) }).eq('id', accessId).throwOnError();
  if (reason === 'unavailable') await edit({ is_active: false });
  if (reason === 'disabled') await edit({ renewal_enabled: false });
  if (reason === 'sale_ended') await edit({ renewal_after_sale: false });
  if (reason === 'free_available') await edit({ price: 0, available_until: null });
  if (reason === 'disputed') await dispute(await previousOrder(), opened);
  if (reason === 'payment_pending' || reason === 'no_source') {
    await revoke();
    await grant('purchase');
    if (reason === 'payment_pending') await previousOrder(true);
  }
  expect(await open()).toMatchObject({ status: 403, body: { code: 'renewal_unavailable', reason } });
  expect(sessions.size).toBe(0);
});

it.each([{ access_version: 9 }, { shown_unit_price: 33 }, { shown_days: 17 }, { currency: 'EUR' }])('re-quotes %j', async change => {
  expect(await open({ renewal: { ...renewal, ...change } })).toMatchObject({ status: 409, body: { code: 'renewal_changed',
    offer: { unit_price: 49, duration_days: 14, currency: 'PLN', access_version: 1 } } });
  expect(sessions.size).toBe(0);
});

it.each([0,79])('charges 49 after sale of a %i PLN product and grants 14 days once, even after edits', async price => {
  await edit({ price });
  expect((await open({ renewal: undefined })).status).toBe(404);
  const { body, status } = await open({ email: seller.email });
  expect(status).toBe(200);
  expect(body.amount).toBe(4900);
  const id = body.checkoutSessionId;
  expect(await order(id)).toMatchObject({ amount: 4900, customer_email: buyer.email, user_id: buyer.id,
    metadata: { sellf_renewal: { access_id: accessId, access_version: 1 } },
    payment_line_items: [{ unit_price: 49, access_duration_override: 14 }] });
  expect((await submit(body)).status).toBe(200);
  const deliver = pay(id);
  await edit({ renewal_duration_days: 7, renewal_price: 60, auto_grant_duration_days: 45, renewal_enabled: false });
  const [http, verified] = await Promise.all([deliver(), verifyPaymentSession(id, buyer)]);
  expect(http).toBe(200);
  expect(verified.access_granted).toBe(true);
  expect(await deliver()).toBe(200);
  const a = (await access())!;
  expect(Date.parse(a.access_expires_at!) - Date.parse(a.access_granted_at!)).toBe(14 * day);
  expect((await order(id)).access_terms).toMatchObject({ [buyer.id + ':' + productId]: { accessId, own: true, grantVersion: 2 } });
});

it('accepts one tab, waits for processing and releases the slot on confirmed expiry', async () => {
  const tabs = await Promise.all([open(), open()]);
  expect(tabs.map(t => t.status).sort()).toEqual([200,409]);
  expect(tabs.find(t => t.status === 409)?.body).toMatchObject({ code: 'renewal_pending' });
  const first = tabs.find(t => t.status === 200)!.body;
  expect([...sessions.values()].filter(s => s.status === 'open')).toHaveLength(1);
  const session = sessions.get(first.checkoutSessionId)!;
  Object.assign(session, { payment_intent: { status: 'processing' } });
  expect(await open({ ownSession: pair(first) })).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_PENDING' } });
  expect(await open()).toMatchObject({ status: 409, body: { code: 'renewal_pending' } });
  session.payment_intent = null;
  expect((await open({ ...pair(first), renewal: undefined, expireOnly: true })).status).toBe(200);
  expect((await order(session.id)).status).toBe('abandoned');
  expect((await open()).status).toBe(200);
});

it.each(['direct','managed'])('rechecks %s placement under lock before releasing the secret', async mode => {
  if (mode === 'managed') await managed();
  created.mockImplementationOnce(() => edit({ renewal_duration_days: 7 }));
  const answer = await open();
  expect(answer).toMatchObject({ status: 409, body: { code: 'renewal_changed', offer: { duration_days: 7 } } });
  expect(answer.body.clientSecret).toBeUndefined();
  expect([...sessions.values()].map(s => s.status)).toEqual(['expired']);
  created.mockImplementationOnce(revoke);
  expect(await open({ renewal: { ...renewal, shown_days: 7 } })).toMatchObject({ status: 403, body: { reason: 'no_access' } });
  expect([...sessions.values()].map(s => s.status)).toEqual(['expired','expired']);
});

it('refuses a change after managed placement', async () => {
  await managed();
  const place = placement.placeOrder;
  vi.spyOn(placement, 'placeOrder').mockImplementationOnce(async (...args) => {
    const result = await place(...args);
    await edit({ renewal_price: 59 });
    return result;
  });
  const result = await open();
  expect(result).toMatchObject({ status: 409, body: { code: 'renewal_changed', offer: { unit_price: 59 } } });
  expect(result.body.clientSecret).toBeUndefined();
  expect([...sessions.values()].map(s => s.status)).toEqual(['expired']);
});

it('rechecks at Pay and retires only the unpaid session', async () => {
  const { body } = await open();
  user = seller;
  expect((await submit(body)).status).toBe(403);
  user = buyer;
  await edit({ renewal_price: 60 });
  expect(await submit(body)).toMatchObject({ status: 409, body: { code: 'renewal_changed', offer: { unit_price: 60 } } });
  expect(sessions.get(body.checkoutSessionId)?.status).toBe('expired');
  expect(stripe.checkout.sessions.update).not.toHaveBeenCalled();
  const next = await open({ renewal: { ...renewal, shown_unit_price: 60 } });
  await revoke();
  expect(await submit(next.body)).toMatchObject({ status: 403, body: { code: 'renewal_unavailable', reason: 'no_access' } });
  expect(sessions.get(next.body.checkoutSessionId)?.status).toBe('expired');
});

it.each(['direct','managed'])('holds the last matching promotion unit in %s', async mode => {
  if (mode === 'managed') await managed();
  await edit({ sale_price: 49, sale_quantity_limit: 1, renewal_price: null });
  const holds = async () => (await db.from('coupon_reservations').select('session_id').eq('product_id', productId).throwOnError()).data;
  const { status, body } = await open();
  expect(status).toBe(200);
  if (mode === 'direct') {
    expect(await holds()).toHaveLength(0);
    expect((await submit(body)).status).toBe(200);
  }
  expect(await holds()).toEqual([{ session_id: body.checkoutSessionId }]);
  await db.from('user_product_access').insert({ user_id: seller.id, product_id: productId,
    grant_source: 'manual', access_granted_at: ago(31), access_expires_at: ago(1) }).throwOnError();
  user = seller;
  expect(await open({ saleSoldOut: true })).toMatchObject({ status: 409, body: { code: 'sale_units_unavailable' } });
  user = buyer;
  expect(await pay(body.checkoutSessionId)()).toBe(200);
  expect((await access())!.access_duration_days).toBe(14);
  expect((await db.from('products').select('sale_quantity_sold').eq('id', productId).single()).data?.sale_quantity_sold).toBe(1);
});

it('keeps ordinary carts and renewals separate in both directions', async () => {
  await edit({ available_until: null });
  const normal = (await open({ renewal: undefined })).body;
  const special = (await open(pair(normal))).body;
  expect(special.amount).toBe(4900);
  expect(special.checkoutSessionId).not.toBe(normal.checkoutSessionId);
  expect(verifyCheckoutBinding(special.bindingToken, { stripeObjectId: special.checkoutSessionId, productId, userId: buyer.id })).toBe(false);
  const regular = (await open({ ...pair(special), renewal: undefined })).body;
  expect(regular.amount).toBe(7900);
  // The second ordinary checkout replaces the first one; the renewal keeps its own.
  expect((await order(normal.checkoutSessionId)).status).toBe('abandoned');
  expect((await order(regular.checkoutSessionId)).status).toBe('pending');
  expect((await order(special.checkoutSessionId)).status).toBe('pending');
  expect(regular.checkoutSessionId).not.toBe(special.checkoutSessionId);
  expect(stripe.checkout.sessions.update).not.toHaveBeenCalled();
  for (const [from,to] of [[regular,special],[special,regular]]) {
    const tx = await order(to.checkoutSessionId);
    const change = await db.rpc('begin_pending_order_update', {
      p_order: { ...tx, session_id: from.checkoutSessionId }, p_lines: tx.payment_line_items,
    }).throwOnError();
    expect(change.data).toMatchObject({ success: false, error: 'order_not_replaceable' });
  }
});

it('checks the saved access, one main line and unchanged terms, and accepts a retry of the same session', async () => {
  const p_order = { product_id: productId, session_id: 'cs_test_' + productId.replaceAll('-', ''), user_id: buyer.id,
    customer_email: buyer.email!, currency: 'PLN', payment_provider: 'stripe', metadata: { sellf_renewal: { access_id: accessId, access_version: 1 } } };
  const line = { product_id: productId, product_name: 'Course', currency: 'PLN', item_type: 'main_product', quantity: 1,
    total_price: 49, unit_price: 49, discounted_total: 49, access_duration_override: 14 };
  for (const patch of [{ quantity: 2, total_price: 98, discounted_total: 98 }, { access_duration_override: 30 }, { discounted_total: 47 },
    { total_price: 48, unit_price: 48, discounted_total: 48 }]) {
    const result = await db.rpc('place_order', { p_order, p_lines: [{ ...line, ...patch }] });
    expect(result.error || result.data).not.toMatchObject({ success: true });
  }
  const place = async () => (await db.rpc('place_order', { p_order, p_lines: [line] }).throwOnError()).data;
  const first = await place();
  expect(first).toMatchObject({ success: true });
  expect(await place()).toEqual(first);
});

it.each(['revoked','version','disputed'])('holds paid renewal once when access is %s', async change => {
  const { body } = await open();
  expect((await submit(body)).status).toBe(200);
  if (change === 'revoked') await revoke();
  if (change === 'version') await db.from('user_product_access').update({ version: 2 }).eq('id', accessId).throwOnError();
  const earlier = change === 'disputed' ? await previousOrder() : null;
  if (earlier) await dispute(earlier, opened);
  const before = await access();
  const deliver = pay(body.checkoutSessionId);
  expect(await deliver()).toBe(200);
  expect(await deliver()).toBe(200);
  expect(await access()).toEqual(before);
  const id = String(sessions.get(body.checkoutSessionId)?.payment_intent);
  expect((await db.from('admin_actions').select('details').eq('target_id', id).eq('action','stripe_payment_needs_reconciliation')).data)
    .toMatchObject([{ details: { reason: 'renewal_access_changed', amount: 4900 } }]);
  if (earlier) {
    await dispute(earlier, won);
    expect(await deliver()).toBe(200);
    expect(Date.parse((await access())!.access_expires_at!)).toBeLessThan(Date.now());
  }
});

it.each(['refund','won','lost'])('recalculates only the new period after %s', async outcome => {
  const { body } = await open();
  expect(await pay(body.checkoutSessionId)()).toBe(200);
  const { id } = await order(body.checkoutSessionId);
  const end = (await access())!.access_expires_at;
  if (outcome === 'refund') {
    await db.from('payment_transactions').update({ status: 'refunded', refunded_amount: 4900 }).eq('id', id).throwOnError();
    await db.rpc('revoke_order_product_access', { p_transaction_id: id, p_product_id: productId, p_user_id: buyer.id }).throwOnError();
  } else {
    await dispute(id, opened);
    expect(await open()).toMatchObject({ status: 403, body: { reason: 'disputed' } });
    await dispute(id, outcome === 'won' ? won : lost);
    if (outcome === 'won') return expect((await access())!.access_expires_at).toBe(end);
  }
  const a = (await access())!;
  expect(Date.parse(a.access_expires_at!)).toBeLessThanOrEqual(Date.now());
  expect((await open({ renewal: { ...renewal, access_version: a.version } })).status).toBe(200);
});

it('keeps the license period independent and freezes inherited access days', async () => {
  await storeSellerKey(db, { sellerId: seller.id, ...generateSellerKeypair(), custody: 'managed' });
  await edit({ issue_license_on_purchase: true, license_duration_days: 90, license_tier: 'pro', renewal_duration_days: null });
  const { body } = await open({ renewal: { ...renewal, shown_days: 30 } });
  const deliver = pay(body.checkoutSessionId);
  await edit({ auto_grant_duration_days: 60 });
  expect(await deliver()).toBe(200);
  expect((await access())!.access_duration_days).toBe(30);
  const license = (await db.from('issued_licenses').select('issued_at,expires_at').eq('product_id', productId).single().throwOnError()).data;
  expect((Date.parse(license.expires_at!) - Date.parse(license.issued_at)) / day).toBeCloseTo(90, 2);
});

it('allows a regular purchase exactly at expiry in both access checks', async () => {
  await edit({ available_until: null });
  const a = (await access())!;
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(a.access_expires_at!));
    expect((await new ProductValidationService(db).checkUserAccess(buyer.id, productId)).isExpired).toBe(true);
    expect((await open({ renewal: undefined })).status).toBe(200);
  } finally { vi.useRealTimers(); }
});

it('rechecks direct terms after saving buyer data', async () => {
  const { body } = await open();
  stripe.checkout.sessions.update.mockImplementationOnce(() => edit({ renewal_duration_days: 9 }));
  expect(await submit(body)).toMatchObject({ status: 409, body: { code: 'renewal_changed', offer: { duration_days: 9 } } });
  expect(sessions.get(body.checkoutSessionId)?.status).toBe('expired');
});

it('does not reprice a managed sale in the same currency', async () => {
  await managed();
  await edit({ sale_price: 49, sale_quantity_limit: 1, renewal_price: null });
  const first = await open({ renewal: { ...renewal, currency: 'pln' } });
  expect(first.status).toBe(200);
  expect(await open()).toMatchObject({ status: 409, body: { code: 'renewal_pending' } });
});

it('settles the saved direct offer when a new promotion sells out after payment', async () => {
  const { body } = await open();
  expect((await submit(body)).status).toBe(200);
  const deliver = pay(body.checkoutSessionId);
  await edit({ sale_price: 49, sale_quantity_limit: 1, sale_quantity_sold: 1 });
  expect(await deliver()).toBe(200);
  expect((await order(body.checkoutSessionId)).status).toBe('completed');
  expect((await access())!.access_duration_days).toBe(14);
});

it('waits for the saved checkout when the intent arrives before Stripe lists its session', async () => {
  await edit({ available_until: null, renewal_price: null });
  const { body } = await open({ renewal: { ...renewal, shown_unit_price: 79 } });
  const deliver = pay(body.checkoutSessionId);
  const pi = await stripe.paymentIntents.retrieve();
  const postIntent = async () => (await webhook(request('webhooks/stripe', {
    id: 'evt_' + crypto.randomUUID(), type: 'payment_intent.succeeded', data: { object: pi },
  }))).status;
  stripe.checkout.sessions.list.mockResolvedValueOnce({ data: [] });
  expect(await postIntent()).toBe(500);
  stripe.checkout.sessions.list.mockResolvedValueOnce({ data: [] });
  expect((await verifyPaymentIntent(pi.id, buyer)).access_granted).toBe(false);
  expect(Date.parse((await access())!.access_expires_at!)).toBeLessThan(Date.now());
  expect(await postIntent()).toBe(200);
  expect(await deliver()).toBe(200);
  expect((await verifyPaymentIntent(pi.id, buyer)).access_granted).toBe(true);
  expect((await access())!.access_duration_days).toBe(14);
  expect((await db.from('payment_transactions').select('session_id').eq('product_id', productId)).data)
    .toEqual([{ session_id: body.checkoutSessionId }]);
});

it('uses the account on the saved renewal for every delivery even with another billing email', async () => {
  const { body } = await open();
  const deliver = pay(body.checkoutSessionId);
  sessions.get(body.checkoutSessionId)!.customer_details!.email = seller.email!;
  expect(await deliver()).toBe(200);
  expect(await deliver()).toBe(200);
  expect(await order(body.checkoutSessionId)).toMatchObject({ customer_email: buyer.email, user_id: buyer.id, status: 'completed' });
  expect((await access())!.access_duration_days).toBe(14);
});

const closeFromAnotherDevice = (cancelAction = false) => open({ renewal: true, expireOnly: true, cancelAction });

it('closes the signed-in buyer’s unpaid renewal from another device and lets them start again', async () => {
  const { body } = await open();
  const id = body.checkoutSessionId;
  expect(await closeFromAnotherDevice()).toEqual({ status: 200, body: { success: true } });
  expect(sessions.get(id)?.status).toBe('expired');
  expect((await order(id)).status).toBe('abandoned');
  expect((await open()).status).toBe(200);
});

it.each([
  ['processing','CHECKOUT_PAYMENT_PENDING'], ['succeeded','CHECKOUT_PAYMENT_PAID'], ['requires_action','CHECKOUT_PAYMENT_ACTION'],
])('keeps the slot for %s when another device asks to close it', async (status, code) => {
  const { body } = await open();
  const session = sessions.get(body.checkoutSessionId)!;
  Object.assign(session, { payment_intent: { status }, payment_status: status === 'succeeded' ? 'paid' : 'unpaid' });
  expect(await closeFromAnotherDevice()).toMatchObject({ status: 409, body: { code } });
  expect(session.status).toBe('open');
  expect((await order(session.id)).status).toBe('pending');
  expect(await open()).toMatchObject({ status: 409, body: { code: 'renewal_pending' } });
  if (status === 'requires_action') {
    expect((await closeFromAnotherDevice(true)).status).toBe(200);
    expect(session.status).toBe('expired');
  }
});

it('requires sign-in to close a renewal without the saved secret', async () => {
  user = null;
  expect((await closeFromAnotherDevice()).status).toBe(401);
});

it('leaves another account’s renewal alone', async () => {
  const { body } = await open();
  user = seller;
  expect((await closeFromAnotherDevice()).status).toBe(200);
  expect(sessions.get(body.checkoutSessionId)?.status).toBe('open');
  expect((await order(body.checkoutSessionId)).status).toBe('pending');
});

it('succeeds with nothing pending and never closes a regular checkout', async () => {
  expect((await closeFromAnotherDevice()).status).toBe(200);
  await edit({ available_until: null });
  const { body } = await open({ renewal: undefined });
  expect((await closeFromAnotherDevice()).status).toBe(200);
  expect(sessions.get(body.checkoutSessionId)?.status).toBe('open');
  expect((await order(body.checkoutSessionId)).status).toBe('pending');
});

it('uses the saved renewal version after the seller disables the offer', async () => {
  const { body } = await open();
  await edit({ renewal_enabled: false });
  await revoke();
  expect((await closeFromAnotherDevice()).status).toBe(200);
  expect(sessions.get(body.checkoutSessionId)?.status).toBe('expired');
});

const hour = 3600000;
async function completedUnpaid(id: string) {
  const session = sessions.get(id)!;
  Object.assign(session, { status: 'complete', payment_status: 'unpaid' });
  return (await webhook(request('webhooks/stripe', { ...checkout, id: crypto.randomUUID(), data: { object: session } }))).status;
}
/** Moves the saved deadline back, as if that much time had passed, then runs the cron job. */
async function cronAfter(id: string, hours: number) {
  const { expires_at } = await order(id);
  if (expires_at) {
    await db.from('payment_transactions').update({ expires_at: new Date(Date.parse(expires_at) - hours * hour).toISOString() })
      .eq('session_id', id).throwOnError();
  }
  await db.rpc('mark_expired_pending_payments').throwOnError();
}

it.each([['a day', null, 25], ['an hour on a limited sale', 5, 2]])('keeps a bank-pending renewal for %s and grants one period', async (_, limit, hours) => {
  // A managed order expires with its Stripe session: an hour on a limited sale.
  if (limit) { await managed(); await edit({ sale_price: 49, sale_quantity_limit: limit, renewal_price: null }); }
  const { body } = await open();
  if (!limit) expect((await submit(body)).status).toBe(200);
  const id = body.checkoutSessionId;
  const session = sessions.get(id)!;
  Object.assign(session, { payment_intent: { status: 'processing' } });
  expect(await completedUnpaid(id)).toBe(200);
  await cronAfter(id, hours);
  expect((await order(id)).status).toBe('pending');
  expect(await closeFromAnotherDevice()).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_PENDING' } });
  expect(await open()).toMatchObject({ status: 409, body: { code: 'renewal_pending' } });
  expect(await pay(id)()).toBe(200);
  expect((await access())!.access_duration_days).toBe(14);
});

it('lets the buyer close a payment the bank rejected after three days and start again', async () => {
  const { body } = await open();
  const id = body.checkoutSessionId;
  expect(await completedUnpaid(id)).toBe(200);
  await cronAfter(id, 72);
  expect((await order(id)).status).toBe('pending');
  Object.assign(sessions.get(id)!, { payment_intent: { status: 'requires_payment_method' } });
  expect((await closeFromAnotherDevice()).status).toBe(200);
  expect((await order(id)).status).toBe('abandoned');
  expect((await open()).status).toBe(200);
});

it('keeps the deadline of an ordinary order awaiting the bank', async () => {
  await edit({ available_until: null });
  const { body } = await open({ renewal: undefined });
  const before = (await order(body.checkoutSessionId)).expires_at;
  expect(await completedUnpaid(body.checkoutSessionId)).toBe(200);
  expect((await order(body.checkoutSessionId)).expires_at).toBe(before);
});

it('asks Stripe to redeliver when the pending renewal cannot be extended', async () => {
  const { body } = await open();
  const real = globalThis.fetch;
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) =>
    init?.method === 'PATCH' && String(input).includes('payment_transactions')
      ? new Response('{"message":"unavailable"}', { status: 503 }) : real(input, init));
  expect(await completedUnpaid(body.checkoutSessionId)).toBe(500);
  fetch.mockRestore();
  expect(await completedUnpaid(body.checkoutSessionId)).toBe(200);
});

it.each([[5, -1], [5, 1], [1, -1], [1, 1]])('leaves the promotion pool alone for an own renewal price (sold %i, ends in %i days)', async (sold, days) => {
  await edit({ sale_price: 49, sale_quantity_limit: 5, sale_quantity_sold: sold, sale_price_until: ago(-days) });
  const { status, body } = await open();
  expect(status).toBe(200);
  expect((await submit(body)).status).toBe(200);
  expect(await pay(body.checkoutSessionId)()).toBe(200);
  expect((await access())!.access_duration_days).toBe(14);
  expect((await db.from('products').select('sale_quantity_sold').eq('id', productId).single()).data?.sale_quantity_sold).toBe(sold);
});

it('sells the last inherited promotion unit to one of two buyers', async () => {
  await edit({ sale_price: 55, sale_quantity_limit: 5, sale_quantity_sold: 4, renewal_price: null });
  const other = await db.from('user_product_access').insert({ user_id: seller.id, product_id: productId,
    grant_source: 'manual', access_granted_at: ago(31), access_expires_at: ago(1) }).select('version').single().throwOnError();
  const first = await open({ renewal: { ...renewal, shown_unit_price: 55 } });
  user = seller;
  const second = await open({ renewal: { ...renewal, shown_unit_price: 55, access_version: other.data.version } });
  const tabs = [[buyer, first], [seller, second]] as const;
  const paid: number[] = [];
  for (const [who, tab] of tabs) {
    expect(tab.status).toBe(200);
    user = who;
    paid.push((await submit(tab.body)).status);
  }
  expect(paid).toEqual([200, 409]);
  user = buyer;
  expect(await pay(first.body.checkoutSessionId)()).toBe(200);
  expect((await db.from('products').select('sale_quantity_sold').eq('id', productId).single()).data?.sale_quantity_sold).toBe(5);
});

it.each([null, 49])('lets an open checkout pay after a sold-out promotion appears (renewal price %s)', async price => {
  await edit({ renewal_price: price });
  const amount = price ?? 79;
  const { body } = await open({ renewal: { ...renewal, shown_unit_price: amount } });
  await edit({ sale_price: amount, sale_quantity_limit: 1, sale_quantity_sold: 1 });
  // An inherited price becomes the promotion price only while units are left, so the offer stays the same.
  expect((await submit(body)).status).toBe(200);
});

it('releases the slot when Stripe no longer knows the buyer’s own session', async () => {
  const { body } = await open();
  sessions.delete(body.checkoutSessionId);
  expect(await closeFromAnotherDevice()).toEqual({ status: 200, body: { success: true } });
  expect((await order(body.checkoutSessionId)).status).toBe('abandoned');
  expect((await open()).status).toBe(200);
});

it('keeps the owner’s order when someone else names a session Stripe does not know', async () => {
  const { body } = await open();
  sessions.delete(body.checkoutSessionId);
  user = seller;
  for (const extra of [{}, { renewal: true }]) {
    expect((await open({ ...pair(body), ...extra, expireOnly: true })).status).toBe(200);
  }
  expect((await order(body.checkoutSessionId)).status).toBe('pending');
});

/** A payment held because a dispute opened before it was paid and was won afterwards. */
async function heldPayment() {
  const { body } = await open();
  const earlier = await previousOrder();
  await dispute(earlier, opened);
  const deliver = pay(body.checkoutSessionId);
  expect(await deliver()).toBe(200);
  await dispute(earlier, won);
  await db.from('payment_transactions').delete().eq('id', earlier).throwOnError();
  const paymentIntent = String(sessions.get(body.checkoutSessionId)!.payment_intent);
  const refund = async (amount: number) => {
    const charge = { ...refunded.data.object, payment_intent: paymentIntent, amount: 4900, amount_refunded: amount, refunded: amount === 4900 };
    stripe.charges.retrieve.mockResolvedValue(charge);
    return (await webhook(request('webhooks/stripe', { ...refunded, id: crypto.randomUUID(), data: { object: charge } }))).status;
  };
  return { id: body.checkoutSessionId, deliver, refund };
}

it('releases the slot after a full refund of a held payment, not after a partial one', async () => {
  const { id, deliver, refund } = await heldPayment();
  expect(await refund(1000)).toBe(200);
  expect((await order(id)).status).toBe('pending');
  expect(await open()).toMatchObject({ status: 409, body: { code: 'renewal_pending' } });
  const before = await access();
  expect(await refund(4900)).toBe(200);
  expect((await order(id)).status).toBe('abandoned');
  expect(await deliver()).toBe(200);
  expect(await access()).toEqual(before);
  expect((await open()).status).toBe(200);
});

it('asks Stripe to redeliver a refund until the held order is released', async () => {
  const { id, refund } = await heldPayment();
  vi.spyOn(expiration, 'abandonPendingCheckoutSession').mockResolvedValueOnce({ success: false, error: 'unavailable', status: 503 });
  expect(await refund(4900)).toBe(500);
  expect(await refund(4900)).toBe(200);
  expect((await order(id)).status).toBe('abandoned');
});

it.each(['renewal_access', 'lock_renewal_access'])('keeps private.%s to its owner', name => {
  const sql = `SELECT has_function_privilege('service_role','private.${name}(uuid,uuid)','EXECUTE')`;
  expect(execFileSync('docker', ['exec', getTestDatabaseContainer(), 'psql', '-U', 'postgres', '-tAc', sql], { encoding: 'utf8' }).trim()).toBe('f');
});
