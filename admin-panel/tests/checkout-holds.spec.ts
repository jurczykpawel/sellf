/**
 * Limited coupons and sale units on the on-site checkout: a payment session holds them from "Pay",
 * a reload keeps the buyer's own discount, and a cart above the units left says how many there are.
 * @see src/lib/checkout/holds.ts
 */
import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { test, startNativeCheckout, clickNativeCheckoutPay, waitForNativeCheckoutReady } from './helpers/checkout-intent';
import { supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { testStripe } from './helpers/stripe-test-events';
import { declineLinkSignup } from './helpers/stripe-link';
import { deleteCoupons } from './helpers/db-cleanup';

const run = randomUUID().slice(0, 8);
const productIds: string[] = [];
const couponIds: string[] = [];
const sessions = new Set<string>();

async function insert(table: string, value: object): Promise<{ id: string }> {
  const { data, error } = await supabaseAdmin.from(table).insert(value).select('id').single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data;
}

async function createProduct(name: string, extra: object = {}) {
  const slug = `holds-${name}-${run}`;
  const { id } = await insert('products', { slug, name: `Holds ${name}`, price: 100, currency: 'PLN', is_active: true, vat_exempt: true, ...extra });
  productIds.push(id);
  return { id, slug };
}

async function createCoupon(productId: string, code: string, limits: object) {
  const { id } = await insert('coupons', { code, name: code, discount_type: 'percentage', discount_value: 20, is_active: true, allowed_product_ids: [productId], ...limits });
  couponIds.push(id);
  return id;
}

async function liveHolds(couponId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from('coupon_reservations').select('session_id')
    .eq('coupon_id', couponId).gt('expires_at', new Date().toISOString());
  if (error) throw error;
  return data.map(row => row.session_id);
}

async function openSession(page: Page): Promise<string> {
  const id = (await (await startNativeCheckout(page)).json()).checkoutSessionId as string;
  sessions.add(id);
  return id;
}

/** Fills the current cart with a test card and clicks Pay; resolves with the answer of the "Pay" save. */
async function payWith(page: Page, number: string) {
  await waitForNativeCheckoutReady(page);
  await page.locator('#fullName').fill('Holds Buyer');
  for (const checkbox of await page.locator('input[type=checkbox][required]').all()) {
    if (await checkbox.isVisible() && !await checkbox.isChecked()) await checkbox.check();
  }
  const card = page.frameLocator('iframe[title="Secure payment input frame"][src*="elements-inner-payment"]');
  await card.locator('input[name=number]').fill(number);
  await card.locator('input[name=expiry]').fill('1234');
  await card.locator('input[name=cvc]').fill('123');
  await declineLinkSignup(card);
  const saved = page.waitForResponse(response => response.url().endsWith('/api/update-payment-metadata'));
  await clickNativeCheckoutPay(page);
  return saved;
}

test.afterAll(async () => {
  for (const id of sessions) {
    const session = await testStripe().checkout.sessions.retrieve(id);
    if (session.status === 'open') await testStripe().checkout.sessions.expire(id).catch(() => undefined);
  }
  const { data: txs } = await supabaseAdmin.from('payment_transactions').select('id').in('product_id', productIds);
  const ids = (txs ?? []).map(tx => tx.id);
  if (ids.length) {
    await supabaseAdmin.from('payment_line_items').delete().in('transaction_id', ids);
    await supabaseAdmin.from('payment_transactions').delete().in('id', ids);
  }
  await supabaseAdmin.from('coupon_reservations').delete().in('product_id', productIds);
  await deleteCoupons(couponIds);
  await supabaseAdmin.from('products').delete().in('id', productIds);
});

test('a one-per-buyer coupon stays with the buyer after a declined card and a reload', async ({ page }) => {
  test.setTimeout(240000);
  const product = await createProduct('reload');
  const code = `ONE${run.toUpperCase()}`;
  const couponId = await createCoupon(product.id, code, { usage_limit_per_user: 1 });
  // The order is left open after payment: the hold is read while the session is the only one alive.
  await page.route(/\/(payment\/success|p\/[^/]+\/payment-status)/, route => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>returned</p>' }));
  await acceptAllCookies(page);
  await page.goto(`/en/checkout/${product.slug}?email=reload-${run}@example.com&coupon=${code}`);
  await openSession(page);
  await expect(page.getByTestId('order-summary-total')).toContainText('80.00');

  expect((await payWith(page, '4000000000000002')).status()).toBe(200);
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (await frame.getByText(/card (has been|was) declined/i).first().isVisible().catch(() => false)) return true;
    }
    return false;
  }, { timeout: 60000 }).toBe(true);
  expect(await liveHolds(couponId)).toHaveLength(1);

  await page.reload();
  const reopened = await openSession(page);
  await expect(page.getByTestId('order-summary-total')).toContainText('80.00');
  expect((await payWith(page, '4242424242424242')).status()).toBe(200);
  await page.waitForURL(/payment-status|payment\/success/, { timeout: 90000 });
  expect(await liveHolds(couponId)).toEqual([reopened]);
  const session = await testStripe().checkout.sessions.retrieve(reopened);
  expect(session.payment_status).toBe('paid');
  expect(session.amount_total).toBe(8000);
});

test('a typed coupon with a total limit holds nothing until Pay, then one use', async ({ page }) => {
  test.setTimeout(240000);
  const product = await createProduct('typed');
  const code = `ALL${run.toUpperCase()}`;
  const couponId = await createCoupon(product.id, code, { usage_limit_global: 1 });
  await acceptAllCookies(page);
  await page.goto(`/en/checkout/${product.slug}?email=typed-${run}@example.com&coupon=UNKNOWN-CODE`);
  await openSession(page);
  await page.getByLabel('Discount code', { exact: true }).fill(code);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const session = await openSession(page);
  await expect(page.getByTestId('order-summary-total')).toContainText('80.00');
  expect(await liveHolds(couponId)).toEqual([]);

  expect((await payWith(page, '4000000000000002')).status()).toBe(200);
  expect(await liveHolds(couponId)).toEqual([session]);
});

for (const [locale, notice] of [['en', 'Only 2 units left at this price'], ['pl', 'W tej cenie zostały 2 sztuki']] as const) {
  test(`${locale}: a cart above the sale units left says how many there are`, async ({ page }) => {
    test.setTimeout(180000);
    const product = await createProduct(`units-${locale}`, {
      sale_price: 60, sale_quantity_limit: 2, sale_quantity_sold: 0,
      checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'] }, { id: 'quantity', min: 1, max: 5, mode: 'checkout' }] },
    });
    await acceptAllCookies(page);
    await page.goto(`/${locale}/checkout/${product.slug}?email=units-${locale}-${run}@example.com`);
    await openSession(page);
    const quantity = page.locator('#checkoutQuantity');
    await quantity.fill('5');
    await expect(page.getByTestId('sale-units-notice')).toHaveText(notice);
    await quantity.fill('2');
    await expect(page.getByTestId('sale-units-notice')).toHaveCount(0);
  });
}
