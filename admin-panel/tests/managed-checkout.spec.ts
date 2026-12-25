/**
 * Managed Payments on the product page against the Stripe sandbox (MP5). Opt-in: MANAGED_SANDBOX=1 with sk_test_
 * keys of an account that has Managed Payments. MANAGED_SHOTS=<dir> also saves screenshots.
 */
import { expect, test, type Page } from '@playwright/test';
import { supabaseAdmin as db } from './helpers/admin-auth';

test.skip(process.env.MANAGED_SANDBOX !== '1' || !process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_'), 'Needs the Managed Payments sandbox');
test.describe.configure({ mode: 'serial' });

const stamp = Date.now();
const slug = `mp5-course-${stamp}`, bumpSlug = `mp5-templates-${stamp}`;
let id = '', bumpId = '';
let previous: Record<string, unknown>;
const shot = async (page: Page, name: string) => {
  if (process.env.MANAGED_SHOTS) await page.screenshot({ path: `${process.env.MANAGED_SHOTS}/${name}.png`, fullPage: true });
};
const sessions = async () => (await db.from('payment_transactions').select('status,custom_field_values').eq('product_id', id)).data!;

test.beforeAll(async () => {
  previous = (await db.from('shop_config').select('managed_payments_enabled,checkout_collect_terms').single()).data!;
  await db.from('shop_config').update({ managed_payments_enabled: true, checkout_collect_terms: true }) // also set it before the server starts: the shop config is cached.not('id', 'is', null);
  const make = async (s: string, name: string, price: number, extra: object = {}) => {
    const { data, error } = await db.from('products').insert({ slug: s, name, price, currency: 'PLN', is_active: true,
      price_includes_vat: true, vat_exempt: true, ...extra }).select('id').single();
    if (error) throw error;
    const mode = await db.from('products').update({ sales_mode: 'managed', stripe_tax_code: 'txcd_20060258' }).eq('id', data.id);
    if (mode.error) throw mode.error;
    return data.id as string;
  };
  id = await make(slug, 'Automatyzacje w n8n od zera', 500,
    { custom_checkout_fields: [{ id: 'nick', type: 'text', label: 'Nick', required: true, max_length: 50 }] });
  bumpId = await make(bumpSlug, 'Pakiet szablonów workflow', 100);
  const bump = await db.from('order_bumps').insert({ main_product_id: id, bump_product_id: bumpId, bump_title: 'Pakiet szablonów workflow', bump_price: 100 });
  if (bump.error) throw bump.error;
});

test.afterAll(async () => {
  await db.from('shop_config').update(previous).not('id', 'is', null);
  await db.from('order_bumps').delete().eq('main_product_id', id);
  for (const product of [id, bumpId]) {
    await db.from('user_product_access').delete().eq('product_id', product);
    await db.from('guest_purchases').delete().eq('product_id', product);
  }
  await db.from('payment_transactions').delete().eq('product_id', id);
  await db.from('products').delete().in('id', [id, bumpId]);
});

async function order(page: Page, locale: 'pl' | 'en') {
  await page.goto(`/${locale}/p/${slug}`);
  const proceed = page.getByRole('button', { name: locale === 'pl' ? 'Przejdź do płatności' : 'Proceed to payment' });
  await expect(proceed).toBeEnabled({ timeout: 30_000 });
  const reject = page.getByRole('button', { name: /Odrzuć|Reject|Decline/i }).first();
  await reject.click({ timeout: 4000 }).catch(() => {}); // the banner appears after hydration and covers the button
  return proceed;
}
const frame = (page: Page) => page.getByTestId('managed-payment').locator('iframe').first();

for (const [locale, width] of [['pl', 390], ['pl', 1280], ['en', 390], ['en', 1280]] as const) {
  test(`${locale} ${width}px: terms and fields come before the Stripe page`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const proceed = await order(page, locale);
    await expect(page.locator('#managed-email')).toHaveCount(0);
    await shot(page, `product-${locale}-${width}`);
    const before = (await sessions()).length;
    await proceed.click();
    await expect(page.getByTestId('managed-payment')).toHaveCount(0);
    expect((await sessions()).length).toBe(before);
    await page.getByLabel('Nick').fill('ada');
    await page.locator('#terms-checkbox').check({ force: true });
    await proceed.click();
    await expect(frame(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.frameLocator('[data-testid="managed-payment"] iframe').first().locator('input').first()).toBeVisible({ timeout: 30_000 });
    expect((await sessions()).filter(s => s.status === 'pending')).toEqual([expect.objectContaining({ custom_field_values: { nick: 'ada' } })]);
    await shot(page, `payment-${locale}-${width}`);
    await page.getByRole('button', { name: locale === 'pl' ? /Zmień zamówienie/ : /Change the order/ }).click();
    await expect(page.getByLabel('Nick')).toHaveValue('ada');
    await expect.poll(async () => (await sessions()).filter(s => s.status === 'pending').length).toBe(0);
  });
}

test('two tabs, an add-on change and a reload keep one open session', async ({ context, page }) => {
  const pay = async (tab: Page) => {
    await tab.getByLabel('Nick').fill('ada');
    await tab.locator('#terms-checkbox').check({ force: true });
    await tab.getByRole('button', { name: 'Przejdź do płatności' }).click();
    await expect(frame(tab)).toBeVisible({ timeout: 30_000 });
  };
  const pending = async () => (await sessions()).filter(s => s.status === 'pending').length;
  await order(page, 'pl');
  await pay(page);
  const second = await context.newPage();
  await order(second, 'pl');
  await second.getByText('Pakiet szablonów workflow').first().click();
  await pay(second);
  await expect.poll(pending).toBe(1);
  await second.reload();
  await order(second, 'pl');
  await pay(second);
  await expect.poll(pending).toBe(1);
});

test('a refused session shows the retry in the same mode', async ({ page }) => {
  let failed = false;
  await page.route('**/api/create-payment-intent', route => {
    if (failed) return route.continue();
    failed = true;
    return route.fulfill({ status: 503, json: { code: 'MANAGED_SESSION_FAILED', error: 'Nie udało się rozpocząć płatności. Spróbuj ponownie.' } });
  });
  const proceed = await order(page, 'pl');
  await page.getByLabel('Nick').fill('ada');
  await page.locator('#terms-checkbox').check({ force: true });
  await proceed.click();
  await shot(page, 'error-pl-1280');
  await page.getByRole('button', { name: 'Spróbuj ponownie' }).click();
  await expect(frame(page)).toBeVisible({ timeout: 30_000 });
});

test('sandbox purchase with an add-on ends on the status page', async ({ page }) => {
  test.setTimeout(150_000);
  const proceed = await order(page, 'pl');
  await page.getByText('Pakiet szablonów workflow').first().click();
  await page.getByLabel('Nick').fill('ada');
  await page.locator('#terms-checkbox').check({ force: true });
  await proceed.click();
  const stripe = page.frameLocator('[data-testid="managed-payment"] iframe').first();
  await stripe.locator('#email').fill(`mp5-buyer-${stamp}@example.test`);
  const card = stripe.getByTestId('card-accordion-item-button');
  if (await card.count()) await card.click({ force: true });
  await stripe.locator('#cardNumber').fill('4242424242424242');
  await stripe.locator('#cardExpiry').fill('12 / 34');
  await stripe.locator('#cardCvc').fill('123');
  await stripe.locator('#billingName').fill('Ada Test');
  const link = stripe.locator('#enableStripePass');
  if (await link.count() && await link.isChecked()) await link.uncheck({ force: true });
  await shot(page, 'sandbox-filled-pl-1280');
  await stripe.getByTestId('hosted-payment-submit-button').click();
  await page.waitForURL(/payment-status/, { timeout: 60_000 });
  await expect(page.getByTestId('managed-sale-note')).toBeVisible({ timeout: 60_000 });
  await shot(page, 'status-pl-1280');
  const paid = (await db.from('payment_transactions').select('status,sales_mode').eq('product_id', id).eq('status', 'completed')).data!;
  expect(paid).toEqual([{ status: 'completed', sales_mode: 'managed' }]);
});
