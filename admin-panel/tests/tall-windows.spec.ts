/** A window taller than the screen scrolls inside its own background; the close button stays in view. @see components/ui/BaseModal.tsx */
import { randomUUID } from 'node:crypto';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './helpers/proxy-test';
import { acceptAllCookies } from './helpers/consent';
import { createTestAdmin, setAuthSession, supabaseAdmin } from './helpers/admin-auth';

const slug = `tall-${randomUUID()}`;
let admin: Awaited<ReturnType<typeof createTestAdmin>>;

test.use({ viewport: { width: 800, height: 450 } });
test.beforeAll(async () => {
  admin = await createTestAdmin('tall-windows');
  const { error } = await supabaseAdmin.from('products').insert({ name: slug, slug, price: 19, currency: 'PLN', is_active: true, embed_enabled: true });
  if (error) throw error;
});
test.beforeEach(async ({ page }) => {
  await acceptAllCookies(page);
  await setAuthSession(page, admin.email, admin.password);
});
test.afterAll(async () => {
  await supabaseAdmin.from('products').delete().eq('slug', slug);
  await admin.cleanup();
});

/** How many areas of the window scroll on their own. */
const scrollers = (dialog: Locator) => dialog.evaluate(node => [...node.querySelectorAll('*')].filter(el =>
  el.tagName !== 'TEXTAREA' && el.tagName !== 'PRE' && /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).length);

/** Scrolls the last thing of the window into view and checks it lies on the window's background. */
async function expectContentOnWindow(page: Page, dialog: Locator, last: Locator) {
  const panel = dialog.locator(':scope > div > div');
  await last.scrollIntoViewIfNeeded();
  const [box, inner] = [await panel.boundingBox(), await last.boundingBox()];
  expect(inner!.y + inner!.height).toBeLessThanOrEqual(box!.y + box!.height + 1);
  expect(await scrollers(dialog)).toBe(1);
  await expect(dialog.getByRole('button', { name: /Zamknij/ }).first()).toBeInViewport();
}

async function openFromProductMenu(page: Page, item: RegExp) {
  await page.goto('/pl/dashboard/products');
  await page.getByPlaceholder(/Szukaj/i).first().fill(slug);
  const row = page.getByRole('row').filter({ hasText: slug });
  await row.getByRole('button', { name: 'Więcej akcji' }).click();
  await page.getByRole('menuitem', { name: item }).or(page.getByRole('button', { name: item })).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const [name, item] of [['embed code', 'Generuj kod osadzania koszyka'], ['login wall', 'Generuj kod login wall']] as const) {
  test(`${name} window keeps its content on the background`, async ({ page }) => {
    const dialog = await openFromProductMenu(page, item);
    await expect(dialog.locator('li').last()).toBeAttached();
    await expectContentOnWindow(page, dialog, dialog.locator(':scope > div > div button').last());
    await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  });
}

test('a window with its own scrolling body keeps one scrollbar', async ({ page }) => {
  await page.goto('/pl/dashboard/webhooks');
  await page.getByRole('button', { name: /Dodaj/ }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expectContentOnWindow(page, dialog, dialog.locator(':scope > div > div button').last());
});
