/**
 * Our paid Stripe payment for a product deleted from this shop cannot be fulfilled and redeliveries would never
 * help: the webhook acknowledges it and the seller sees it in Payments as a paid payment waiting for a decision.
 * A product that still exists but was deactivated after checkout started is fulfilled instead.
 * A paid payment whose coupon can no longer be counted (E1-B1: the embed collects the e-mail only in Stripe, the
 * buyer already used the code) is saved as an order and listed for the seller with a link to it (refund there).
 * A paid payment whose promotion ended while the buyer was paying is saved at the charged amount, granted once and
 * listed for the seller with its reason, however many times Stripe delivers it.
 * Real sandbox events (`stripe trigger`) carrying this installation's marker.
 * @see src/lib/stripe/payment-reconciliation.ts
 */
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { loginAsAdmin, createTestAdmin, supabaseAdmin as db } from './helpers/admin-auth';
import { paidCheckoutEvent, clearPaidCheckout, sendStripeEvent } from './helpers/stripe-test-events';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';
import { PAYMENT_RECONCILIATION_ACTION } from '@/lib/stripe/payment-reconciliation';
import type Stripe from 'stripe';

test.describe.configure({ mode: 'serial' });
test.skip(!process.env.STRIPE_WEBHOOK_SECRET || !process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_'), 'Stripe sandbox keys required');

let sessionId = '';
let paymentIntentId = '';
let inactiveSessionId = '';
let inactiveProductId = '';
const couponCleanup: { productId: string; couponId: string; sessions: string[]; payments: string[] } = { productId: '', couponId: '', sessions: [], payments: [] };
const priceCleanup = { productId: '', sessionId: '', paymentId: '', email: '' };

test.afterAll(async () => {
  if (priceCleanup.paymentId) await db.from('admin_actions').delete().eq('action', PAYMENT_RECONCILIATION_ACTION).eq('target_id', priceCleanup.paymentId);
  if (priceCleanup.email) await db.from('auth_mail_retries').delete().eq('email', priceCleanup.email);
  if (priceCleanup.sessionId) await clearPaidCheckout(priceCleanup.sessionId);
  if (priceCleanup.productId) {
    await db.from('guest_purchases').delete().eq('product_id', priceCleanup.productId);
    await db.from('payment_line_items').delete().eq('product_id', priceCleanup.productId);
    await db.from('payment_transactions').delete().eq('product_id', priceCleanup.productId);
    await db.from('products').delete().eq('id', priceCleanup.productId);
  }
  if (couponCleanup.payments.length) await db.from('admin_actions').delete().eq('action', PAYMENT_RECONCILIATION_ACTION).in('target_id', couponCleanup.payments);
  for (const id of couponCleanup.sessions) await clearPaidCheckout(id);
  if (couponCleanup.couponId) {
    await db.from('coupon_redemptions').delete().eq('coupon_id', couponCleanup.couponId);
    await db.from('coupon_reservations').delete().eq('coupon_id', couponCleanup.couponId);
  }
  if (couponCleanup.productId) {
    await db.from('guest_purchases').delete().eq('product_id', couponCleanup.productId);
    await db.from('payment_line_items').delete().eq('product_id', couponCleanup.productId);
    await db.from('payment_transactions').delete().eq('product_id', couponCleanup.productId);
  }
  if (couponCleanup.couponId) await db.from('coupons').delete().eq('id', couponCleanup.couponId);
  if (couponCleanup.productId) await db.from('products').delete().eq('id', couponCleanup.productId);
  if (paymentIntentId) await db.from('admin_actions').delete().eq('action', PAYMENT_RECONCILIATION_ACTION).eq('target_id', paymentIntentId);
  if (sessionId) await clearPaidCheckout(sessionId);
  if (inactiveSessionId) await clearPaidCheckout(inactiveSessionId);
  if (inactiveProductId) {
    await db.from('guest_purchases').delete().eq('product_id', inactiveProductId);
    await db.from('payment_line_items').delete().eq('product_id', inactiveProductId);
    await db.from('payment_transactions').delete().eq('product_id', inactiveProductId);
    await db.from('products').delete().eq('id', inactiveProductId);
  }
});

test('a paid payment for a product deactivated after checkout is fulfilled, not parked for a decision @J611', async ({ request }) => {
  test.setTimeout(180000);
  const { data: product, error } = await db.from('products')
    .insert({ name: 'Wyłączony kurs', slug: `inactive-${randomUUID()}`, price: 49.99, currency: 'usd', is_active: true }).select('id').single();
  expect(error).toBeNull();
  inactiveProductId = product!.id;
  const email = `inactive-product-${Date.now()}@example.com`;
  const event = await paidCheckoutEvent(product!.id, email, 4999, { sellf_instance: await getStripeInstanceId() });
  inactiveSessionId = (event.data.object as Stripe.Checkout.Session).id;
  expect((await db.from('products').update({ is_active: false }).eq('id', product!.id)).error).toBeNull();

  const response = await sendStripeEvent(request, event);
  expect(response.status()).toBe(200);
  expect(await response.json()).not.toHaveProperty('skipped');
  const { data: tx } = await db.from('payment_transactions').select('status, amount').eq('session_id', inactiveSessionId).single();
  expect(tx).toMatchObject({ status: 'completed', amount: 4999 });
  const { count: purchases } = await db.from('guest_purchases').select('id', { count: 'exact', head: true }).eq('customer_email', email).eq('product_id', product!.id);
  expect(purchases).toBe(1);
  const { count: parked } = await db.from('admin_actions').select('id', { count: 'exact', head: true }).eq('action', PAYMENT_RECONCILIATION_ACTION).eq('details->>session_id', inactiveSessionId);
  expect(parked).toBe(0);
});

test('a paid payment for a deleted product is acknowledged and shown to the seller for a decision @J610', async ({ request, page }) => {
  test.setTimeout(180000);
  const { data: product, error } = await db.from('products')
    .insert({ name: 'Usunięty kurs', slug: `deleted-${randomUUID()}`, price: 49.99, currency: 'usd', is_active: true }).select('id').single();
  expect(error).toBeNull();
  expect((await db.from('products').delete().eq('id', product!.id)).error).toBeNull();
  const email = `deleted-product-${Date.now()}@example.com`;
  const event = await paidCheckoutEvent(product!.id, email, 4999, { sellf_instance: await getStripeInstanceId() });
  const session = event.data.object as Stripe.Checkout.Session;
  sessionId = session.id;
  paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent!.id;

  for (let delivery = 0; delivery < 2; delivery++) expect((await sendStripeEvent(request, event)).status()).toBe(200);
  const { data: rows } = await db.from('admin_actions').select('details').eq('action', PAYMENT_RECONCILIATION_ACTION).eq('target_id', paymentIntentId);
  expect(rows).toHaveLength(1);
  expect(rows![0].details).toMatchObject({ amount: 4999, currency: 'usd', customer_email: email, product_id: product!.id });

  const admin = await createTestAdmin('reconciliation-panel');
  try {
    await loginAsAdmin(page, admin.email, admin.password);
    await page.goto('/pl/dashboard/payments');
    const panel = page.getByTestId('payments-reconciliation');
    await expect(panel).toBeVisible({ timeout: 30000 });
    await expect(panel.locator('summary')).toContainText(/na Twoją decyzję/);
    const row = panel.locator('tr', { hasText: paymentIntentId });
    await expect(row).toContainText(email);
    await expect(row).toContainText('49,99');
  } finally { await admin.cleanup(); }
});

test('a second paid purchase with a coupon already used by that e-mail is saved and shown to the seller @J612', async ({ request, page }) => {
  test.setTimeout(240000);
  const { data: product, error } = await db.from('products')
    .insert({ name: 'Kurs z kodem', slug: `coupon-limit-${randomUUID()}`, price: 49.99, currency: 'usd', is_active: true }).select('id').single();
  expect(error).toBeNull();
  couponCleanup.productId = product!.id;
  const coupon = await db.from('coupons').insert({ code: `LIMIT-${randomUUID()}`.toUpperCase(), discount_type: 'percentage', discount_value: 10,
    usage_limit_per_user: 1, allowed_product_ids: [product!.id] }).select('id').single();
  expect(coupon.error).toBeNull();
  couponCleanup.couponId = coupon.data!.id;
  const email = `coupon-limit-${Date.now()}@example.com`;
  const metadata = { sellf_instance: await getStripeInstanceId(), coupon_id: coupon.data!.id, has_coupon: 'true' };
  // Two embedded sessions, the e-mail typed in Stripe each time: both are charged before Sellf learns the e-mail.
  const events = [await paidCheckoutEvent(product!.id, email, 4499, metadata), await paidCheckoutEvent(product!.id, email, 4499, metadata)];
  const sessions = events.map(event => event.data.object as Stripe.Checkout.Session);
  couponCleanup.sessions.push(...sessions.map(session => session.id));
  const payments = sessions.map(session => typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent!.id);
  couponCleanup.payments.push(...payments);

  for (const event of [events[0], events[1], events[1]]) {
    const response = await sendStripeEvent(request, event);
    expect(response.status()).toBe(200);
    expect(await response.json()).not.toHaveProperty('skipped');
  }
  const { data: orders } = await db.from('payment_transactions').select('session_id, status, amount, order_number, metadata')
    .in('session_id', sessions.map(session => session.id));
  expect(orders).toHaveLength(2);
  const second = orders!.find(order => order.session_id === sessions[1].id)!;
  expect(orders!.every(order => order.status === 'completed' && order.amount === 4499)).toBe(true);
  expect(second.metadata).toMatchObject({ coupon_not_redeemed: 'You have already used this code' });
  const { data: redemptions } = await db.from('coupon_redemptions').select('transaction_id').eq('coupon_id', coupon.data!.id);
  expect(redemptions).toHaveLength(1);
  const { data: records } = await db.from('admin_actions').select('target_id, details').eq('action', PAYMENT_RECONCILIATION_ACTION).in('target_id', payments);
  expect(records).toEqual([expect.objectContaining({ target_id: payments[1],
    details: expect.objectContaining({ reason: 'coupon_not_redeemed', order_number: second.order_number, amount: 4499 }) })]);

  const admin = await createTestAdmin('coupon-limit-panel');
  try {
    await loginAsAdmin(page, admin.email, admin.password);
    await page.goto('/pl/dashboard/payments');
    const row = page.getByTestId('payments-reconciliation').locator('tr', { hasText: payments[1] });
    await expect(row).toContainText('Kod rabatowy nienaliczony', { timeout: 30000 });
    await expect(row).toContainText('44,99');
    await row.getByRole('link', { name: `Otwórz zamówienie #${second.order_number}` }).click();
    await expect(page).toHaveURL(new RegExp(`[?&]order=${second.order_number}(?:&|$)`));
    await expect(page.getByRole('dialog', { name: 'Szczegóły transakcji' })).toBeVisible({ timeout: 30000 });
  } finally { await admin.cleanup(); }
});

test('a paid purchase at a promotion that ended during payment is saved once and shown with its reason @J613', async ({ request, page }) => {
  test.setTimeout(240000);
  const { data: product, error } = await db.from('products').insert({ name: 'Kurs w promocji', slug: `sale-ended-${randomUUID()}`,
    price: 49.99, sale_price: 39.99, sale_price_until: new Date(Date.now() + 3600_000).toISOString(), currency: 'usd', is_active: true })
    .select('id').single();
  expect(error).toBeNull();
  priceCleanup.productId = product!.id;
  priceCleanup.email = `sale-ended-${Date.now()}@example.com`;
  const event = await paidCheckoutEvent(product!.id, priceCleanup.email, 3999, { sellf_instance: await getStripeInstanceId() });
  const session = event.data.object as Stripe.Checkout.Session;
  priceCleanup.sessionId = session.id;
  priceCleanup.paymentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent!.id;
  // The promotion ends after the buyer was charged and before Sellf receives the payment.
  expect((await db.from('products').update({ sale_price_until: new Date(Date.now() - 60_000).toISOString() }).eq('id', product!.id)).error).toBeNull();

  for (let delivery = 0; delivery < 2; delivery++) {
    const response = await sendStripeEvent(request, event);
    expect(response.status()).toBe(200);
    expect(await response.json()).not.toHaveProperty('skipped');
  }
  const { data: orders } = await db.from('payment_transactions').select('id, status, amount, order_number, metadata').eq('session_id', session.id);
  expect(orders).toEqual([expect.objectContaining({ status: 'completed', amount: 3999, metadata: expect.objectContaining({ reconciliation_reason: 'price_changed' }) })]);
  const { data: access } = await db.from('guest_purchases').select('product_id').eq('transaction_id', orders![0].id);
  expect(access).toEqual([{ product_id: product!.id }]);
  const { data: mails } = await db.from('auth_mail_retries').select('id').eq('email', priceCleanup.email);
  expect(mails).toHaveLength(1);
  const { data: records } = await db.from('admin_actions').select('details').eq('action', PAYMENT_RECONCILIATION_ACTION).eq('target_id', priceCleanup.paymentId);
  expect(records).toEqual([expect.objectContaining({ details: expect.objectContaining({ reason: 'price_changed', order_number: orders![0].order_number, amount: 3999 }) })]);

  const admin = await createTestAdmin('price-changed-panel');
  try {
    await loginAsAdmin(page, admin.email, admin.password);
    await page.goto('/pl/dashboard/payments');
    const row = page.getByTestId('payments-reconciliation').locator('tr', { hasText: priceCleanup.paymentId });
    await expect(row).toContainText('Cena zmieniła się w trakcie płatności', { timeout: 30000 });
    await expect(row).toContainText('39,99');
    await row.getByRole('link', { name: `Otwórz zamówienie #${orders![0].order_number}` }).click();
    await expect(page).toHaveURL(new RegExp(`[?&]order=${orders![0].order_number}(?:&|$)`));
    await expect(page.getByRole('dialog', { name: 'Szczegóły transakcji' })).toBeVisible({ timeout: 30000 });
  } finally { await admin.cleanup(); }
});
