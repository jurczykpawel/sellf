/** Guided tutorials: first-visit start, per-user memory, every tutorial walked on its real screen, keyboard, mobile and menu. */
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { supabaseAdmin as db } from './helpers/admin-auth';
import { checkAccessibility } from './helpers/axe';
import { SCREEN_READY_MS, expectTutorialIntro, markSeen, menuName, mustAct, pollSeen, popover, popoverTitle, seenTutorials, stepText, tutorialAdmin, walk } from './helpers/tutorials';
import { openFormSection } from './helpers/product-form';
import type { Page } from '@playwright/test';

if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SUPABASE_URL ?? '')) throw new Error('Requires a local disposable Supabase stack');
test.setTimeout(90_000);

const cleanups: Array<() => Promise<unknown>> = [];
test.afterEach(async ({ page }, info) => { if (info.status === 'passed') await page.close(); while (cleanups.length) await cleanups.pop()!(); });
async function checked<T>({ data, error }: { data: T; error: unknown }): Promise<NonNullable<T>> { if (error) throw error; return data!; }
async function productFixture(prefix: string, extra: Record<string, unknown> = {}) {
  const name = `${prefix} ${randomUUID().slice(0, 8)}`;
  const product = await checked(await db.from('products').insert({ name, slug: name.toLowerCase().replaceAll(' ', '-'), description: '', price: 50, currency: 'PLN', vat_rate: 23, ...extra }).select('id').single());
  cleanups.push(() => db.from('products').delete().eq('id', product.id));
  return { ...product, name };
}
async function admin(page: Page, prefix: string, autostart = true) {
  const session = await tutorialAdmin(page, prefix, autostart);
  cleanups.push(() => session.cleanup());
  return session;
}
async function openProductSection(page: Page, productName: string, section: 'Dane w koszyku' | 'Terminy i miejsca') {
  await page.goto('/pl/dashboard/products');
  const search = page.getByPlaceholder(/Szukaj/i).first();
  await search.fill(productName);
  await page.locator('tr').filter({ hasText: productName }).locator('button[title*="Edytuj"], button[title*="Edit"]').first().click();
  await openFormSection(page, section);
}

test('store templates tutorial starts on the first visit, is remembered per user and can be replayed from the help menu @J210', async ({ page, browser }) => {
  const session = await admin(page, 'tour-templates');
  await page.goto('/pl/dashboard/templates');
  await expectTutorialIntro(page, 'storefront-templates');
  await walk(page, 'storefront-templates', ['intro', 'workspace', 'template', 'sections', 'section', 'appearance', 'save', 'preview']);
  await pollSeen(session.userId).toEqual(['storefront-templates']);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Szablony sklepu' })).toBeVisible();
  await page.waitForFunction(() => performance.now() > 3000);
  await expect(popover(page)).toHaveCount(0);

  await page.getByTestId('tutorial-menu-button').click();
  await page.getByTestId('tutorial-start-storefront-templates').click();
  await expect(popoverTitle(page)).toHaveText(stepText('storefront-templates', 'intro').title);
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);

  const other = await browser.newPage();
  const second = await admin(other, 'tour-templates-b');
  await other.goto('/pl/dashboard/templates');
  await expectTutorialIntro(other, 'storefront-templates');
  await pollSeen(second.userId).toContain('storefront-templates');
  await other.close();
});

test('product offer tutorial walks the offer editor of a chosen product @J211', async ({ page }) => {
  const session = await admin(page, 'tour-offer');
  const product = await productFixture('Oferta samouczek');
  await page.goto(`/pl/dashboard/templates?surface=offer&product=${product.id}`);
  await walk(page, 'offer-page', ['intro', 'product', 'save', 'publication', 'sections', 'editor']);
  await pollSeen(session.userId).toEqual(['offer-page']);
});

test('business cart tutorial starts when the custom cart is switched on and its prompt waits for a click when started by hand @J212', async ({ page }) => {
  const session = await admin(page, 'tour-profile');
  // The one-off form tutorial was already shown; this test watches the cart tutorial start on its own.
  await markSeen(session.userId, ['product-form']);
  const product = await productFixture('Koszyk samouczek');
  await openProductSection(page, product.name, 'Dane w koszyku');
  await expect(page.getByLabel('Własny koszyk dla tego produktu')).not.toBeChecked();
  await page.waitForFunction(() => performance.now() > 3000);
  await expect(popover(page)).toHaveCount(0);

  await page.getByLabel('Własny koszyk dla tego produktu').check();
  await expect(popoverTitle(page)).toHaveText(stepText('b2b-checkout-profile', 'intro').title);
  await walk(page, 'b2b-checkout-profile', ['intro', 'enable', 'buyer', 'recipient', 'quantity', 'participants']);
  await pollSeen(session.userId).toEqual(['b2b-checkout-profile', 'product-form']);

  await page.getByLabel('Własny koszyk dla tego produktu').uncheck();
  await page.getByTestId('tutorial-help-b2b-checkout-profile').click();
  await popover(page).locator('.driver-popover-next-btn').click();
  await expect(popover(page).locator('.driver-popover-description')).toHaveText(stepText('b2b-checkout-profile', 'enable').bodyAct!);
  await expect(popover(page).locator('.driver-popover-next-btn')).toHaveText('Dalej');
  await popover(page).locator('.driver-popover-next-btn').click();
  await expect(popover(page).locator('.driver-popover-description')).toHaveText(mustAct);
  await page.getByLabel('Własny koszyk dla tego produktu').check();
  await expect(popoverTitle(page)).toHaveText(stepText('b2b-checkout-profile', 'buyer').title);
});

test('event tutorial leads from switching on event mode to adding a date and a price tier @J213', async ({ page }) => {
  const session = await admin(page, 'tour-events');
  await markSeen(session.userId, ['product-form']);
  const product = await productFixture('Wydarzenie samouczek');
  await openProductSection(page, product.name, 'Terminy i miejsca');
  await expect(page.getByRole('region', { name: 'Terminy i ceny' })).toBeVisible();
  await page.getByLabel('Tryb wydarzenia', { exact: true }).check();
  await expect(popoverTitle(page)).toHaveText(stepText('events', 'intro').title);
  await popover(page).locator('.driver-popover-next-btn').click();
  await expect(popoverTitle(page)).toHaveText(stepText('events', 'enable').title);
  await popover(page).locator('.driver-popover-next-btn').click();
  await expect(popoverTitle(page)).toHaveText(stepText('events', 'addSession').title);
  await expect(popover(page).locator('.driver-popover-description')).toHaveText(stepText('events', 'addSession').bodyAct!);
  await expect(popover(page).locator('.driver-popover-next-btn')).toHaveText('Dalej');
  await page.getByRole('button', { name: 'Dodaj termin', exact: true }).click();
  await walk(page, 'events', ['session', 'tier', 'addTier']);
  await expect(page.getByRole('group', { name: /^Termin 1/ })).toBeVisible();
  await pollSeen(session.userId).toEqual(['events', 'product-form']);
});

test('product form tutorial starts once on the first form opening, walks the six sections and the buyer summary, and replays from the form', async ({ page }) => {
  const session = await admin(page, 'tour-form');
  await page.goto('/pl/dashboard/products');
  await page.locator('button', { hasText: /Dodaj produkt/i }).click();
  await expect(popoverTitle(page)).toHaveText(stepText('product-form', 'intro').title);
  await walk(page, 'product-form', ['intro', 'scenario', 'basics', 'delivery', 'cart', 'schedule', 'offer', 'sales', 'summary']);
  await pollSeen(session.userId).toEqual(['product-form']);
  await expect(page.getByRole('dialog')).toHaveCount(1);

  await page.reload();
  await page.locator('button', { hasText: /Dodaj produkt/i }).click();
  await expect(page.getByRole('dialog').getByRole('group', { name: 'Co sprzedajesz?' })).toBeVisible();
  await page.waitForFunction(() => performance.now() > 3000);
  await expect(popover(page)).toHaveCount(0);

  const help = page.getByTestId('tutorial-help-product-form');
  await help.click();
  await expect(popoverTitle(page)).toHaveText(stepText('product-form', 'intro').title);
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(help).toBeFocused();
});

test('bank transfer settings tutorial covers the payment tab @J214', async ({ page }) => {
  const session = await admin(page, 'tour-transfer');
  await page.goto('/pl/dashboard/settings?tab=payments');
  await walk(page, 'bank-transfer-setup', ['intro', 'enable', 'account', 'due', 'reservation', 'save']);
  await pollSeen(session.userId).toEqual(['bank-transfer-setup']);
});

test.describe('unpaid transfer order', () => {
  let bankConfig: Record<string, unknown>;
  test.beforeAll(async () => {
    bankConfig = await checked(await db.from('bank_transfer_config').select('*').single());
    await checked(await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: 'Sklep samouczek', bank_account_number: 'PL61109010140000071219812874' }).eq('id', true).select());
  });
  test.afterAll(async () => { await db.from('bank_transfer_config').update(bankConfig).eq('id', true); });

  test('guides the seller through settling an order that waits for a transfer @J215', async ({ page }) => {
    const session = await admin(page, 'tour-unpaid');
    const product = await productFixture('Przelew samouczek', { vat_exempt: true, checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person', 'organization'], bank_transfer_for: ['organization'] }] } });
    const buyer = `tour-unpaid-${randomUUID()}@example.com`;
    const lines = [{ product_id: product.id, item_type: 'main_product', quantity: 1, unit_price: 50, total_price: 50, discounted_total: 50, currency: 'PLN' }];
    const placed = await checked(await db.rpc('bank_transfer_order', { p_order: { product_id: product.id, currency: 'PLN', customer_email: buyer, order_details: { v: 1, buyer: { type: 'organization', terms_accepted: true } }, metadata: { locale: 'pl' } }, p_lines: lines })) as { transaction_id: string };
    cleanups.push(() => db.from('payment_transactions').delete().eq('id', placed.transaction_id));
    await page.goto('/pl/dashboard/payments');
    await expectTutorialIntro(page, 'payments-orders');
    await page.keyboard.press('Escape');
    await expect(popover(page)).toHaveCount(0);
    await page.getByPlaceholder(/e-mail|email/i).first().fill(buyer);
    // The search filters the list after a pause: open the details from this order's own row, not whatever row is first.
    await page.getByRole('row').filter({ hasText: buyer }).getByRole('button', { name: 'Szczegóły' }).click();
    await walk(page, 'unpaid-orders', ['intro', 'instructions', 'markPaid', 'cancel', 'lifecycle', 'invoice']);
    await pollSeen(session.userId).toContain('unpaid-orders');
    const help = page.getByTestId('tutorial-help-unpaid-orders');
    await help.click();
    for (let step = 0; step < 5; step++) await popover(page).locator('.driver-popover-next-btn').click();
    await expect(popoverTitle(page)).toHaveText(stepText('unpaid-orders', 'invoice').title);
    await page.keyboard.press('Escape');
    await expect(popover(page)).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(help).toBeFocused();
  });
});

test('affiliate programme tutorial introduces the programme screens @J216', async ({ page }) => {
  const session = await admin(page, 'tour-affiliates');
  await page.goto('/pl/dashboard/affiliates');
  const { count } = await db.from('affiliate_memberships').select('id', { count: 'exact', head: true });
  await walk(page, 'affiliates', ['intro', 'navigation', 'settings', 'applications', ...(count ? ['member'] : [])]);
  await pollSeen(session.userId).toEqual(['affiliates']);
});

test('license tutorial covers issuing and managing product licenses @J217', async ({ page }) => {
  const session = await admin(page, 'tour-licenses');
  await page.goto('/pl/dashboard/licenses');
  await walk(page, 'licenses', ['intro', 'issue', 'filters', 'table']);
  await pollSeen(session.userId).toEqual(['licenses']);
});

test('purchase source tutorial covers retention and channel rules @J218', async ({ page }) => {
  const session = await admin(page, 'tour-sources');
  await page.goto('/pl/dashboard/settings?tab=legal');
  await walk(page, 'attribution', ['intro', 'retention', 'rules', 'addRule', 'save']);
  await pollSeen(session.userId).toEqual(['attribution']);
});

test('payments tutorial walks the list and points at the order details @J219', async ({ page }) => {
  const session = await admin(page, 'tour-payments');
  const product = await productFixture('Platnosc samouczek');
  const row = await checked(await db.from('payment_transactions').insert({ session_id: `cs_test_tour_${Date.now()}`, product_id: product.id, customer_email: `tour-pay-${randomUUID()}@example.com`, amount: 5000, currency: 'PLN', status: 'completed', stripe_payment_intent_id: `pi_test_tour_${Date.now()}` }).select('id').single());
  cleanups.push(() => db.from('payment_transactions').delete().eq('id', row.id));
  await page.goto('/pl/dashboard/payments');
  await walk(page, 'payments-orders', ['intro', 'stats', 'filters', 'table', 'details', 'ordersTab', 'ordersFilters'], { ordersTab: () => page.getByRole('tab', { name: 'Zamówienia' }).click() });
  await pollSeen(session.userId).toEqual(['payments-orders']);
});

test('tutorial popover is a labelled dialog operated from the keyboard without accessibility violations', async ({ page }) => {
  await admin(page, 'tour-keyboard');
  await page.goto('/pl/dashboard/templates');
  await expectTutorialIntro(page, 'storefront-templates');
  const dialog = popover(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('role', 'dialog');
  await expect(dialog).toHaveAttribute('aria-labelledby', 'driver-popover-title');
  await expect(dialog).toHaveAttribute('aria-describedby', 'driver-popover-description');
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.driver-popover') !== null)).toBe(true);
  const results = await checkAccessibility(page, { excludeSelectors: ['body > :not(.driver-popover)'] });
  expect(results.violations).toEqual([]);
  const settled = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await settled();
  await page.keyboard.press('ArrowRight');
  await expect(popoverTitle(page)).toHaveText(stepText('storefront-templates', 'workspace').title);
  await settled();
  await page.keyboard.press('ArrowLeft');
  await expect(popoverTitle(page)).toHaveText(stepText('storefront-templates', 'intro').title);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.driver-popover') === null)).toBe(true);
});

test('tutorial fits a 390 px phone screen and the help menu stays reachable', async ({ page }) => {
  await admin(page, 'tour-mobile');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/pl/dashboard/templates');
  await expect(popoverTitle(page)).toBeVisible();
  for (let step = 0; step < 4; step++) {
    const box = await popover(page).boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    await expect(popover(page).locator('.driver-popover-next-btn')).toBeInViewport();
    await popover(page).locator('.driver-popover-next-btn').click();
  }
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);
  await page.getByTestId('tutorial-menu-button').click();
  await expect(page.getByTestId('tutorial-start-storefront-templates')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('help menu lists the open screen first and opens other tutorials on their screens', async ({ page }) => {
  await admin(page, 'tour-menu', false);
  await page.goto('/pl/dashboard/templates');
  await page.getByTestId('tutorial-menu-button').click();
  await expect(page.getByTestId('tutorial-start-storefront-templates')).toHaveText(menuName('storefront-templates'));
  await expect(page.getByTestId('tutorial-link-b2b-checkout-profile')).toContainText('Produkty, edycja produktu');
  await page.getByTestId('tutorial-link-attribution').click();
  await expect(page).toHaveURL(/dashboard\/settings\?tab=legal&tutorial=attribution|dashboard\/settings\?tab=legal$/);
  await expectTutorialIntro(page, 'attribution');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tutorial-menu-button')).toBeVisible();
});

test('offer tutorial starts from the help menu before a product is chosen and continues in the chosen product editor @J300', async ({ page }) => {
  await admin(page, 'tour-offer-menu', false);
  const product = await productFixture('Oferta z menu');
  await page.goto('/pl/dashboard/templates?surface=offer&tutorial=offer-page');
  await expectTutorialIntro(page, 'offer-page');
  await popover(page).locator('.driver-popover-next-btn').click();
  await expect(popoverTitle(page)).toHaveText(stepText('offer-page', 'product').title);
  await expect(popover(page).locator('.driver-popover-description')).toHaveText(stepText('offer-page', 'product').bodyAct!);
  await page.getByRole('searchbox', { name: /Wybierz produkt/ }).fill(product.name);
  await page.getByRole('button', { name: `Dodaj ${product.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`product=${product.id}`));
  await expect(page.locator('[data-tour="offer-savebar"]')).toBeVisible();
  await walk(page, 'offer-page', ['intro', 'product', 'save', 'publication', 'sections', 'editor']);
});

test('an order opened from a link does not start the payments list tutorial over its window @J301', async ({ page }) => {
  const session = await admin(page, 'tour-order-link');
  const product = await productFixture('Link do zamowienia');
  const row = await checked(await db.from('payment_transactions').insert({ session_id: `cs_test_link_${Date.now()}`, product_id: product.id, customer_email: `tour-link-${randomUUID()}@example.com`, amount: 5000, currency: 'PLN', status: 'completed', stripe_payment_intent_id: `pi_test_link_${Date.now()}` }).select('id, order_number').single());
  cleanups.push(() => db.from('payment_transactions').delete().eq('id', row.id));
  await page.goto(`/pl/dashboard/payments?order=${row.order_number}`);
  await expect(page.getByRole('heading', { name: 'Szczegóły transakcji' })).toBeVisible();
  await page.waitForFunction(() => performance.now() > 3000);
  await expect(popover(page)).toHaveCount(0);
  expect(await seenTutorials(session.userId)).toEqual([]);
});

test('event mode explains why it is unavailable instead of offering a tutorial that cannot continue @J302', async ({ page }) => {
  await admin(page, 'tour-event-off', false);
  const product = await productFixture('Wydarzenie dowolna cena', { allow_custom_price: true });
  await openProductSection(page, product.name, 'Terminy i miejsca');
  await expect(page.getByLabel('Tryb wydarzenia', { exact: true })).toBeDisabled();
  await expect(page.locator('#event-mode-unavailable')).toHaveText(/tylko dla produktu jednorazowego/);
  await expect(page.getByTestId('tutorial-help-events')).toHaveCount(0);
});

test('closing a tutorial returns focus to the control that started it and each step is announced @J303', async ({ page }) => {
  await admin(page, 'tour-focus', false);
  await page.goto('/pl/dashboard/templates');
  await page.getByTestId('tutorial-menu-button').click();
  const start = page.getByTestId('tutorial-start-storefront-templates');
  await start.focus();
  await page.keyboard.press('Enter');
  await expect(popoverTitle(page)).toHaveText(stepText('storefront-templates', 'intro').title);
  await expect(popover(page)).toHaveAttribute('aria-modal', 'true');
  await expect(page.getByTestId('tutorial-announcer')).toHaveAttribute('aria-live', 'polite');
  await expect(page.getByTestId('tutorial-announcer')).toContainText(stepText('storefront-templates', 'intro').title);
  await popover(page).locator('.driver-popover-next-btn').click();
  await expect(page.getByTestId('tutorial-announcer')).toContainText(stepText('storefront-templates', 'workspace').title);
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);
  // The menu item that started it closed with the menu, so focus lands on the help button that opened the menu.
  await expect(page.getByTestId('tutorial-menu-button')).toBeFocused();
});

test('Done closes the payments tutorial before opening the Orders tab @J219', async ({ page }) => {
  await admin(page, 'tour-payments-done');
  const product = await productFixture('Platnosc gotowe');
  const row = await checked(await db.from('payment_transactions').insert({ session_id: `cs_test_${randomUUID().replaceAll('-', '')}`, product_id: product.id, customer_email: `tour-done-${randomUUID()}@example.com`, amount: 5000, currency: 'PLN', status: 'completed' }).select('id').single());
  cleanups.push(() => db.from('payment_transactions').delete().eq('id', row.id));
  await page.goto('/pl/dashboard/payments');
  await expectTutorialIntro(page, 'payments-orders');
  for (const key of ['intro', 'stats', 'filters', 'table', 'details']) {
    await expect(popoverTitle(page)).toHaveText(stepText('payments-orders', key).title);
    await popover(page).locator('.driver-popover-next-btn').click();
  }
  await expect(popoverTitle(page)).toHaveText(stepText('payments-orders', 'ordersTab').title);
  await expect(popover(page).locator('.driver-popover-next-btn')).toHaveText('Gotowe');
  await popover(page).locator('.driver-popover-next-btn').click();
  await expect(popover(page)).toHaveCount(0);
});

test('Escape after launching a tutorial through menu navigation returns focus to help @J303', async ({ page }) => {
  await admin(page, 'tour-navigation-focus', false);
  await page.goto('/pl/dashboard/templates');
  await page.getByTestId('tutorial-menu-button').click();
  await page.getByTestId('tutorial-link-payments-orders').click();
  // The link navigates to another screen: wait for that screen like the other help-menu tests do.
  await expectTutorialIntro(page, 'payments-orders');
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);
  await expect(page.getByTestId('tutorial-menu-button')).toBeFocused();
});

test('tutorial links switch between settings tabs in both directions without a reload @J214 @J218', async ({ page }) => {
  await admin(page, 'tour-settings-switch', false);
  await page.goto('/pl/dashboard/settings?tab=payments');
  for (const id of ['attribution', 'bank-transfer-setup'] as const) {
    await page.getByTestId('tutorial-menu-button').click();
    await page.getByTestId(`tutorial-link-${id}`).click();
    await expectTutorialIntro(page, id);
    await page.keyboard.press('Escape');
    await expect(popover(page)).toHaveCount(0);
  }
});

test('Escape dismisses the tutorial while preserving the edited product and returning focus @J212', async ({ page }) => {
  await admin(page, 'tour-parent-escape', false);
  const product = await productFixture('Samouczek Escape');
  await openProductSection(page, product.name, 'Dane w koszyku');
  await page.getByLabel('Własny koszyk dla tego produktu').check();
  const help = page.getByTestId('tutorial-help-b2b-checkout-profile');
  await help.click();
  await expect(popoverTitle(page)).toHaveText(stepText('b2b-checkout-profile', 'intro').title);
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(help).toBeFocused();
  await help.click();
  await expect(popoverTitle(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.getByLabel('Własny koszyk dla tego produktu').focus();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(2);
});

test('Appearance stays below the sticky save bar when highlighted on a phone @J210', async ({ page }) => {
  await admin(page, 'tour-sticky');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/en/dashboard/templates');
  await expect(popover(page)).toBeVisible({ timeout: SCREEN_READY_MS });
  for (let index = 0; index < 5; index++) {
    await expect(popover(page)).toBeVisible();
    await popover(page).locator('.driver-popover-next-btn').click();
  }
  const target = page.locator('[data-tour="template-appearance"]');
  await expect(target).toHaveClass(/driver-active-element/);
  await expect.poll(async () => {
    const box = await target.boundingBox();
    const bar = await page.locator('[data-editor-savebar]').boundingBox();
    return box!.y >= bar!.y + bar!.height && box!.y + box!.height <= 844;
  }).toBe(true);
  await page.screenshot({ path: test.info().outputPath('appearance.png') });
  await page.keyboard.press('Escape');
});

test('license filters tutorial describes email search in Polish and English @J217', async ({ page }) => {
  await admin(page, 'tour-license-copy', false);
  for (const [locale, description] of [
    ['pl', 'Szukaj po e-mailu, a listę zawężaj do źródła (zakup, ręczna) i statusu.'],
    ['en', 'Search by email and narrow the list by source (purchase, manual) and status.'],
  ]) {
    await page.goto(`/${locale}/dashboard/licenses?tutorial=licenses`);
    await expect(popover(page)).toBeVisible({ timeout: SCREEN_READY_MS });
    await popover(page).locator('.driver-popover-next-btn').click();
    await popover(page).locator('.driver-popover-next-btn').click();
    await expect(popover(page).locator('.driver-popover-description')).toHaveText(description);
    await page.screenshot({ path: test.info().outputPath(`licenses-${locale}.png`) });
    await page.keyboard.press('Escape');
    await expect(popover(page)).toHaveCount(0);
  }
});

test('starts every registered tutorial from the help menu and reaches its first target @J210', async ({ page }) => {
  expect(process.env.SLOT_TICKET).toBeTruthy();
  test.setTimeout(180_000);
  const { TUTORIAL_IDS, TUTORIALS } = await import('../src/lib/tutorials/registry');
  await admin(page, 'tour-menu-all', false);
  const product = await productFixture('Menu tutorials');
  const transfer = await checked(await db.from('payment_transactions').insert({
    pricing_snapshot_version: 1, product_id: product.id,
    customer_email: `menu-${randomUUID()}@example.com`, amount: 5000, currency: 'PLN',
    status: 'awaiting_payment', payment_provider: 'bank_transfer',
    transfer_details: { holder: 'Tutorial shop', account: 'PL61109010140000071219812874', title: 'Tutorial order' },
  }).select('id').single());
  cleanups.push(() => db.from('payment_transactions').delete().eq('id', transfer.id));
  for (const id of TUTORIAL_IDS) {
    await test.step(id, async () => {
      await page.goto('/pl/dashboard');
      await page.getByTestId('tutorial-menu-button').click();
      await page.getByTestId(`tutorial-link-${id}`).click();
      await expectTutorialIntro(page, id);
      await popover(page).locator('.driver-popover-next-btn').click();
      await expect(popoverTitle(page)).toHaveText(stepText(id, TUTORIALS[id].steps[1].key).title);
      await expect(page.locator('.driver-active-element').first()).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(popover(page)).toHaveCount(0);
    });
  }
});

test('explains how to prepare an unpaid transfer order when none exists @J215', async ({ page }) => {
  expect(process.env.SLOT_TICKET).toBeTruthy();
  await admin(page, 'tour-menu-empty', false);
  await page.route('**/api/v1/payments?**', async route => {
    if (new URL(route.request().url()).searchParams.get('status') !== 'awaiting_payment') { await route.continue(); return; }
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, data: [], pagination: { ...body.pagination, has_more: false, next_cursor: null } } });
  });
  await page.goto('/pl/dashboard');
  const unpaidList = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/payments'
    && new URL(response.url()).searchParams.get('status') === 'awaiting_payment', { timeout: SCREEN_READY_MS });
  await page.getByTestId('tutorial-menu-button').click();
  await page.getByTestId('tutorial-link-unpaid-orders').click();
  await unpaidList;
  await expect(page.getByRole('status').filter({ hasText: 'Brak nieopłaconego zamówienia przelewem' })).toBeVisible();
  await expect(popover(page)).toHaveCount(0);
});
