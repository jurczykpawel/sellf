/**
 * Managed Payments on the product page against the Stripe sandbox (MP5). Opt-in: MANAGED_SANDBOX=1 with sk_test_
 * keys of an account that has Managed Payments. MANAGED_SHOTS=<dir> also saves screenshots.
 */
import { clickStripePay } from './helpers/checkout-intent';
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

test.beforeAll(async ({ browser }) => {
  test.setTimeout(200_000);
  previous = (await db.from('shop_config').select('managed_payments_enabled,checkout_collect_terms').single()).data!;
  const on = await db.from('shop_config').update({ managed_payments_enabled: true, checkout_collect_terms: true }).not('id', 'is', null);
  if (on.error) throw on.error;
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
  // The storefront caches the shop config for 60 s: wait until the page shows the terms the run has just turned on.
  const probe = await browser.newPage();
  await expect.poll(async () => {
    await probe.goto(`/pl/p/${slug}`);
    return probe.locator('#terms-checkbox').waitFor({ state: 'attached', timeout: 5000 }).then(() => true, () => false);
  }, { timeout: 150_000, intervals: [5000] }).toBe(true);
  await probe.close();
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

async function order(page: Page, locale: 'pl' | 'en', email = `mp5-${stamp}@example.com`) {
  await page.goto(`/${locale}/p/${slug}`);
  const proceed = page.getByRole('button', { name: locale === 'pl' ? 'Przejdź do płatności' : 'Proceed to payment' });
  await expect(proceed).toBeEnabled({ timeout: 30_000 });
  const reject = page.getByRole('button', { name: /Odrzuć|Reject|Decline/i }).first();
  await reject.click({ timeout: 4000 }).catch(() => {}); // the banner appears after hydration and covers the button
  await expect(reject).toBeHidden();
  await page.locator('#managed-email').fill(email);
  return proceed;
}
const frame = (page: Page) => page.getByTestId('managed-payment').locator('iframe').first();

for (const [locale, width] of [['pl', 390], ['pl', 1280], ['en', 390], ['en', 1280]] as const) {
  test(`${locale} ${width}px: terms and fields come before the Stripe page`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const proceed = await order(page, locale);
    await expect(page.locator('#managed-email')).toHaveValue(`mp5-${stamp}@example.com`);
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
  const email = `mp5-buyer-${stamp}@example.test`;
  const proceed = await order(page, 'pl', email);
  await page.getByRole('button', { name: 'Dodaj' }).click();
  await expect(page.getByText('600,00 zł').first()).toBeVisible();
  await page.getByLabel('Nick').fill('ada');
  await page.locator('#terms-checkbox').check({ force: true });
  await proceed.click();
  const stripe = page.frameLocator('[data-testid="managed-payment"] iframe').first();
  const card = stripe.getByTestId('card-accordion-item-button');
  if (await card.count()) await card.click({ force: true });
  await stripe.locator('#cardNumber').fill('4242424242424242');
  await stripe.locator('#cardExpiry').fill('12 / 34');
  await stripe.locator('#cardCvc').fill('123');
  await stripe.locator('#billingName').fill('Ada Test');
  const stripeLink = stripe.locator('#enableStripePass');
  if (await stripeLink.count() && await stripeLink.isChecked()) await stripeLink.uncheck({ force: true });
  // The frame grows with its content; the button must lie inside it at both widths and accept a click.
  const submit = stripe.getByTestId('hosted-payment-submit-button');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => {
      const box = await submit.boundingBox(), outer = await frame(page).boundingBox();
      return box!.y + box!.height <= outer!.y + outer!.height + 1;
    }).toBe(true);
    await submit.click({ trial: true });
    await shot(page, `sandbox-filled-pl-${width}`);
  }
  const linkSent = page.waitForResponse('**/api/auth/magic-link', { timeout: 120_000 });
  await clickStripePay(submit);
  await page.waitForURL(/payment-status/, { timeout: 60_000 }).catch(async error => {
    console.log('STRIPE', (await stripe.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 600));
    throw error;
  });
  await expect(page.getByTestId('managed-sale-note')).toBeVisible({ timeout: 60_000 });
  await shot(page, 'status-pl-1280');
  const paid = (await db.from('payment_transactions').select('id,status,sales_mode,amount').eq('product_id', id).eq('status', 'completed')).data!;
  expect(paid).toEqual([expect.objectContaining({ sales_mode: 'managed', amount: 60000 })]);
  const lines = (await db.from('payment_line_items').select('product_id,item_type').eq('transaction_id', paid[0].id)).data!;
  expect(lines.map(l => l.product_id).sort()).toEqual([id, bumpId].sort());
  // A guest's access, add-on included, is granted when the account for the buying e-mail is confirmed.
  // The status page sends the sign-in link, which creates that account; the buyer then confirms the address.
  expect((await linkSent).ok()).toBe(true);
  const link = await db.auth.admin.generateLink({ type: 'magiclink', email });
  const userId = link.data.user!.id;
  const confirmed = await db.auth.admin.updateUserById(userId, { email_confirm: true });
  if (confirmed.error) throw confirmed.error;
  const granted = async () => (await db.from('user_product_access').select('product_id').eq('user_id', userId)).data!
    .map(row => row.product_id).sort();
  await expect.poll(granted).toEqual([id, bumpId].sort());
  await db.from('user_product_access').delete().eq('user_id', userId);
  await db.auth.admin.deleteUser(userId);
});
