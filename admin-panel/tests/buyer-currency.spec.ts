/** The product page in the buyer currency: price, switch, open order, bank transfer and a missing answer.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createTestAdmin, loginAsAdmin, supabaseAdmin as db } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { test, waitForNativeCheckoutReady } from './helpers/checkout-intent';
import { buyFrom, createCourse, sellInEuro, shot } from './helpers/foreign-sales';
import { openSettingsTab, PAYMENTS_TAB } from './helpers/settings-tabs';

const TEXT = {
  pl: { currency: 'Waluta:', eur: '22,99 €', regular: '27,99 €', pln: '99,99 zł', payEur: '26,99 €', payPln: '116,99 zł', again: '89,99 zł', equivalent: 'Równowartość 99,99 zł',
    hint: 'Pokazujemy ceny w euro, bo wygląda na to, że kupujesz z Niemiec.', paying: 'Płacisz w euro.', inBase: 'Zapłać w złotych (116,99 zł)',
    transfer: 'Przelew tradycyjny jest dostępny tylko w złotych.', back: 'Przełącz na PLN' },
  en: { currency: 'Currency:', eur: '€22.99', regular: '€27.99', pln: 'PLN 99.99', payEur: '€26.99', payPln: 'PLN 116.99', again: 'PLN 89.99', equivalent: 'Equivalent to PLN 99.99',
    hint: 'We show prices in euros because it looks like you are buying from Germany.', paying: 'You are paying in euros.', inBase: 'PLN 116.99',
    transfer: 'Traditional bank transfer is available only in', back: 'Switch to PLN' },
};
let restore: (() => Promise<void>) | undefined;
let course: Awaited<ReturnType<typeof createCourse>> | undefined;
test.beforeEach(async ({ page }) => { test.setTimeout(150000); restore = await sellInEuro(); await acceptAllCookies(page); });
test.afterEach(async () => { try { await course?.remove(); } finally { course = undefined; await restore?.(); restore = undefined; } });

const price = (page: Page) => page.getByTestId('product-price-display');
const total = (page: Page) => page.getByTestId('order-summary-total');
const payButton = (page: Page) => page.locator('[data-checkout-session-id] button[type="submit"]');
/** The page, the button and the saved order name one amount. */
async function expectCharge(page: Page, text: string, currency: string, amount: number) {
  await waitForNativeCheckoutReady(page);
  await expect(total(page)).toHaveText(text);
  await expect(payButton(page)).toContainText(text);
  const session = await page.locator('[data-checkout-session-id]').getAttribute('data-checkout-session-id');
  const { data } = await db.from('payment_transactions').select('amount,currency').eq('session_id', session!).single().throwOnError();
  expect(data).toEqual({ amount, currency });
}

for (const locale of ['pl', 'en'] as const) for (const width of [390, 1280]) {
  const t = TEXT[locale];
  test(`${locale} ${width}px: euro for Germany, then a remembered switch to PLN`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    course = await createCourse(locale);
    await buyFrom(page, 'DE');
    await page.goto(`/${locale}/checkout/${course.slug}?coupon=${course.code}`);
    await expect(price(page)).toHaveText(t.eur);
    await expect(page.getByText(t.regular, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(t.equivalent)).toBeVisible();
    await expect(page.getByText(t.hint)).toBeVisible();
    expect((await context.cookies()).map(cookie => cookie.name)).not.toContain('sellf_currency');
    await page.locator('#checkoutEmail').fill('anna@example.com');
    await page.getByRole('button', { name: course.bumpName }).click();
    await expectCharge(page, t.payEur, 'EUR', 2699);
    await expect(page.getByTestId('buyer-currency-summary')).toContainText(t.paying);
    await expect(page.getByTestId('buyer-currency-summary').getByRole('button')).toContainText(t.inBase);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll').toBe(true);
    await shot(page, `${locale}-${width}-eur`);

    await page.getByLabel(t.currency).focus();
    await page.getByLabel(t.currency).selectOption('PLN');
    await expectCharge(page, t.payPln, 'PLN', 11699);
    await expect(price(page)).toHaveText(t.pln);
    await expect(page.locator('#checkoutEmail')).toHaveValue('anna@example.com');
    await expect(page.getByRole('button', { name: course.bumpName })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.locator('body').innerText()).not.toContain('€');
    const cookie = (await context.cookies()).find(item => item.name === 'sellf_currency')!;
    expect(cookie).toMatchObject({ value: 'PLN', sameSite: 'Lax' });
    expect(cookie.expires - Date.now() / 1000).toBeGreaterThan(179 * 86400);
    await shot(page, `${locale}-${width}-pln`);

    await page.reload();
    await expect(price(page)).toHaveText(t.pln);
    await expect(page.getByLabel(t.currency)).toHaveValue('PLN');
    await expectCharge(page, t.again, 'PLN', 8999);
  });
}

for (const locale of ['pl', 'en'] as const) test(`${locale}: bank transfer returns with the product currency`, async ({ page }) => {
  const t = TEXT[locale];
  const { data: bank } = await db.from('bank_transfer_config').select('*').single().throwOnError();
  try {
    await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: 'Local test shop', bank_account_number: 'PL61109010140000071219812874' }).eq('id', true).throwOnError();
    course = await createCourse(locale, { checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] } });
    await buyFrom(page, 'DE');
    await page.goto(`/${locale}/checkout/${course.slug}`);
    await expect(price(page)).toHaveText(t.eur);
    await expect(page.getByText(t.transfer)).toBeVisible();
    await expect(page.locator('input[name=payment-method]')).toHaveCount(0);
    await shot(page, `${locale}-1280-transfer-eur`);
    await waitForNativeCheckoutReady(page);
    await page.getByRole('button', { name: t.back }).click();
    await expect(price(page)).toHaveText(t.pln);
    await expectCharge(page, t.pln, 'PLN', 9999);
    await page.locator('input[name=payment-method][value=transfer]').check();
    await expect(page.getByText(t.transfer)).toHaveCount(0);
    await shot(page, `${locale}-1280-transfer-pln`);
  } finally { await db.from('bank_transfer_config').upsert(bank!).throwOnError(); }
});

test('sells in PLN when the currency answer never comes', async ({ page }) => {
  course = await createCourse('pl');
  await page.route('**/api/public/products/*/currency', () => {});
  await page.goto(`/pl/checkout/${course.slug}`);
  await expect(price(page)).toHaveAttribute('aria-busy', 'true');
  const waiting = await price(page).boundingBox();
  await expect(price(page)).toHaveText(TEXT.pl.pln, { timeout: 15000 });
  expect((await price(page).boundingBox())!.height).toBe(waiting!.height);
  await expect(page.getByLabel('Waluta:')).toHaveCount(0);
  await expectCharge(page, TEXT.pl.pln, 'PLN', 9999);
});

test('shows no choice and asks no rate when foreign sales are off', async ({ page }) => {
  await db.from('shop_config').update({ foreign_sales_mode: 'off' }).not('id', 'is', null).throwOnError();
  course = await createCourse('pl');
  const asked: string[] = [];
  page.on('request', request => { if (request.url().endsWith('/currency')) asked.push(request.url()); });
  await page.goto(`/pl/checkout/${course.slug}`);
  await expectCharge(page, TEXT.pl.pln, 'PLN', 9999);
  await expect(page.getByLabel('Waluta:')).toHaveCount(0);
  expect(asked).toEqual([]);
});

test('an admin switches foreign sales on and a buyer from Germany sees euros', async ({ page }) => {
  await db.from('shop_config').update({ foreign_sales_mode: 'off' }).not('id', 'is', null).throwOnError();
  const admin = await createTestAdmin('foreign-sales');
  try {
    await loginAsAdmin(page, admin.email, admin.password);
    const settings = page.getByRole('region', { name: /^(Foreign sales|Sprzedaż za granicę)$/ });
    await openSettingsTab(page, PAYMENTS_TAB, settings);
    await settings.getByRole('radio', { name: /Sellf conversion|Nasze przeliczanie/ }).check();
    await settings.getByRole('button', { name: /^(Save|Zapisz)$/ }).click();
    await expect.poll(async () => (await db.from('shop_config').select('foreign_sales_mode').single()).data?.foreign_sales_mode).toBe('convert');
    await settings.scrollIntoViewIfNeeded();
    await shot(page, 'admin-1280-settings');
    course = await createCourse('en');
    await buyFrom(page, 'DE');
    await page.goto(`/en/checkout/${course.slug}`);
    await expectCharge(page, TEXT.en.eur, 'EUR', 2299);
  } finally { await admin.cleanup(); }
});
