/**
 * External link and text materials: the admin adds both in the product form, a buyer with access gets the
 * button with the seller's label and the formatted text, a signed-in visitor without access gets neither.
 * @see src/components/DigitalContentRenderer.tsx
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

import { createTestAdmin, createTestUser, loginAsAdmin, setAuthSession, supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { openFormSection } from './helpers/product-form';

const run = randomUUID().slice(0, 8);
const slug = `materials-${run}`;
const url = `https://teams.example.org/meet/${run}`;
const users: Array<{ cleanup: () => Promise<void> }> = [];
let productId: string;

test.beforeAll(async () => {
  const product = await supabaseAdmin.from('products').insert({ name: `Materials ${run}`, slug, price: 40, currency: 'PLN', is_active: true,
    vat_rate: 23, content_delivery_type: 'content', content_config: { content_items: [] } }).select('id').single();
  expect(product.error).toBeNull();
  productId = product.data!.id;
});

test.afterAll(async () => {
  await supabaseAdmin.from('user_product_access').delete().eq('product_id', productId);
  await supabaseAdmin.from('products').delete().eq('id', productId);
  for (const user of users) await user.cleanup();
});

test('admin adds a link and a text, the buyer sees both', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const admin = await createTestAdmin('materials-admin');
  users.push(admin);
  await loginAsAdmin(page, admin.email, admin.password);
  await page.goto(`/en/dashboard/products?open=${productId}`);
  const dialog = page.getByRole('dialog');
  await openFormSection(page, /What the buyer gets/);

  const add = dialog.getByRole('button', { name: 'Add Content Item' });
  const items = dialog.getByTestId('content-item');
  await add.click();
  await items.nth(0).getByRole('combobox', { name: 'Content type' }).selectOption('external_link');
  await items.nth(0).getByPlaceholder('Title').fill('Weekly meeting');
  await items.nth(0).getByPlaceholder('URL').fill(url);
  await items.nth(0).getByRole('textbox', { name: 'Button label' }).fill('Join the meeting');
  await add.click();
  await items.nth(1).getByRole('combobox', { name: 'Content type' }).selectOption('markdown_text');
  await items.nth(1).getByPlaceholder('Title').fill('Notes');
  await items.nth(1).getByRole('textbox', { name: 'Text in Markdown' }).fill('## Agenda\n\n**Bring** a laptop');
  await expect(items.nth(1).getByTestId('markdown-preview').getByRole('heading', { name: 'Agenda' })).toBeVisible();

  const saved = page.waitForResponse(response => response.url().includes(`/api/v1/products/${productId}`) && response.request().method() === 'PATCH');
  await dialog.getByRole('button', { name: /^(Update Product|Save)/ }).click();
  expect((await saved).status()).toBe(200);

  const buyer = await createTestUser('materials-buyer');
  const stranger = await createTestUser('materials-stranger');
  users.push(buyer, stranger);
  expect((await supabaseAdmin.from('user_product_access').insert({ product_id: productId, user_id: buyer.userId })).error).toBeNull();

  const buyerContext = await browser.newContext();
  const buyerPage = await buyerContext.newPage();
  await acceptAllCookies(buyerPage);
  await setAuthSession(buyerPage, buyer.email, buyer.password);
  await buyerPage.goto(`/en/p/${slug}`);
  const link = buyerPage.getByRole('link', { name: 'Join the meeting' });
  await expect(link).toHaveAttribute('href', url);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(buyerPage.getByRole('heading', { name: 'Agenda' })).toBeVisible();
  await expect(buyerPage.locator('strong', { hasText: 'Bring' })).toBeVisible();

  await buyerContext.close();

  const strangerContext = await browser.newContext();
  const strangerPage = await strangerContext.newPage();
  await setAuthSession(strangerPage, stranger.email, stranger.password);
  const denied = await strangerPage.request.get(`/api/public/products/${slug}/content`);
  expect(denied.status()).toBe(403);
  expect(await denied.text()).not.toContain(url);
  await strangerContext.close();
});

test('the product page shows a signed-in visitor without access neither the text nor the link', async ({ page }) => {
  const id = randomUUID().slice(0, 8);
  const address = `https://teams.example.org/meet/${id}`;
  const product = await supabaseAdmin.from('products').insert({ name: `Locked ${id}`, slug: `materials-locked-${id}`, price: 40,
    currency: 'PLN', is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config: { content_items: [
      { id: 'l', type: 'external_link', title: 'Meeting', order: 1, is_active: true, config: { url: address } },
      { id: 't', type: 'markdown_text', title: 'Notes', order: 2, is_active: true, config: { markdown: `secret-${id}` } },
    ] } }).select('id').single();
  expect(product.error).toBeNull();
  const visitor = await createTestUser('materials-visitor');
  users.push(visitor);
  try {
    await setAuthSession(page, visitor.email, visitor.password);
    const response = await page.goto(`/en/p/materials-locked-${id}`);
    expect(response!.status()).toBe(200);
    await expect(page.getByText(`Locked ${id}`).first()).toBeVisible();
    // The server HTML carries the whole page payload, so this covers what hydration would render too.
    const html = await response!.text();
    expect(html).not.toContain(address);
    expect(html).not.toContain(`secret-${id}`);
    // Control: the same page does carry both once the visitor has access.
    expect((await supabaseAdmin.from('user_product_access').insert({ product_id: product.data!.id, user_id: visitor.userId })).error).toBeNull();
    const granted = await (await page.goto(`/en/p/materials-locked-${id}`))!.text();
    expect(granted).toContain(address);
    expect(granted).toContain(`secret-${id}`);
  } finally {
    await supabaseAdmin.from('user_product_access').delete().eq('product_id', product.data!.id);
    await supabaseAdmin.from('products').delete().eq('id', product.data!.id);
  }
});
