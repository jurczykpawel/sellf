/** What a buyer sees around payment, in a real browser. Own products and users, found by their keys. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { acceptAllCookies } from './helpers/consent';
import { waitForHydration } from './helpers/hydration';
import { createTestUser, setAuthSession, supabaseAdmin } from './helpers/admin-auth';

const tag = randomUUID().slice(0, 8);
const ids: string[] = [];
let buyer: Awaited<ReturnType<typeof createTestUser>>;
let groupId = '';
let integrationsBefore: Record<string, unknown> | null = null;

async function product(slug: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await supabaseAdmin.from('products').insert({ name: `Kurs ${slug}`, slug: `${slug}-${tag}`,
    description: 'Opis po polsku', price: 200, currency: 'PLN', is_active: true, icon: '📦', ...extra }).select().single();
  if (error) throw error;
  ids.push(data.id);
  return data;
}

test.beforeAll(async () => {
  buyer = await createTestUser(`buyer-view-${tag}`);
  // Before the first page load: the server keeps the integrations it read.
  const { data } = await supabaseAdmin.from('integrations_config').select('gtm_container_id,facebook_pixel_id,cookie_consent_enabled').eq('id', 1).maybeSingle();
  integrationsBefore = data;
  const saved = await supabaseAdmin.from('integrations_config').upsert({ id: 1, gtm_container_id: 'GTM-BUYER1', facebook_pixel_id: '123456789012345', cookie_consent_enabled: true });
  if (saved.error) throw saved.error;
});

test.afterAll(async () => {
  await supabaseAdmin.from('integrations_config').update(integrationsBefore ?? { gtm_container_id: null, facebook_pixel_id: null }).eq('id', 1);
  if (groupId) await supabaseAdmin.from('variant_groups').delete().eq('id', groupId);
  await supabaseAdmin.from('user_product_access').delete().in('product_id', ids);
  await supabaseAdmin.from('products').delete().in('id', ids);
  await buyer.cleanup();
});

test('the English checkout shows the translation, Polish stays', async ({ page }) => {
  await acceptAllCookies(page);
  const item = await product('translated', { content_config: { localized: { en: { name: `Course ${tag}`, description: 'English text' } } } });
  await page.goto(`/en/checkout/${item.slug}`);
  await expect(page.getByRole('heading', { name: `Course ${tag}` })).toBeVisible();
  await expect(page.getByText('English text')).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(`Course ${tag}`));
  await page.goto(`/pl/checkout/${item.slug}`);
  await expect(page.getByRole('heading', { name: item.name })).toBeVisible();
});

test('a variant on sale shows the lowest price of the last 30 days', async ({ page }) => {
  await acceptAllCookies(page);
  const sale = await product('variant-sale', { price: 349, sale_price: 299 });
  const plain = await product('variant-plain');
  const { data: group, error } = await supabaseAdmin.from('variant_groups').insert({ name: `Group ${tag}`, slug: `group-${tag}` }).select().single();
  if (error) throw error;
  groupId = group.id;
  await supabaseAdmin.from('product_variant_groups').insert([sale, plain].map((p, i) => ({ group_id: group.id, product_id: p.id, variant_name: p.name, display_order: i })));
  await page.goto(`/pl/v/${group.slug}`);
  await expect(page.getByTestId('omnibus-price')).toHaveCount(1);
  await page.getByTestId('omnibus-price').getByRole('button').click();
  await expect(page).toHaveURL(new RegExp(`/v/${group.slug}`));
});

test('a sign-out in another tab turns the checkout and the product page into the guest view', async ({ page, context }) => {
  await acceptAllCookies(page);
  const paid = await product('signout-paid');
  const owned = await product('signout-owned', { content_config: { content_items: [] } });
  await supabaseAdmin.from('user_product_access').insert({ user_id: buyer.userId, product_id: owned.id });
  await page.goto('/pl');
  await setAuthSession(page, buyer.email, buyer.password);
  const content = await context.newPage();
  await page.goto(`/pl/checkout/${paid.slug}`);
  await content.goto(`/pl/p/${owned.slug}`);
  const ownEmail = page.locator('[id="buyer.email"]').filter({ hasText: buyer.email });
  await expect(ownEmail).toBeVisible({ timeout: 30_000 });
  await expect(content).toHaveURL(new RegExp(`/p/${owned.slug}`));

  await waitForHydration(content.getByRole('heading', { level: 1 }));
  await context.clearCookies({ name: /^sb-/ });
  for (const tab of [page, content]) await tab.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  await expect(ownEmail).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('#checkoutEmail')).toBeEditable({ timeout: 30_000 });
  await expect(page.locator('#checkoutEmail')).toHaveValue('');
  await expect(content.locator('input[type="email"]')).toBeEditable({ timeout: 30_000 });
});

/** The test only reads what is there after the page settled; it creates neither dataLayer nor fbq. */
async function delivered(page: Page, ga4: string, pixel: string) {
  return page.evaluate(([ga4Name, pixelName]) => {
    const w = window as unknown as { dataLayer?: unknown[]; fbq?: { queue?: ArrayLike<unknown>[] } };
    const layer = (w.dataLayer ?? []) as Record<string, unknown>[];
    const queue = (w.fbq?.queue ?? []).map(call => Array.from(call));
    const consent = (step: string) => layer.findIndex(entry => (entry as unknown as ArrayLike<unknown>)[0] === 'consent' && (entry as unknown as ArrayLike<unknown>)[1] === step);
    const event = layer.findIndex(entry => entry.event === ga4Name);
    return { layer: layer.filter(entry => entry.event === ga4Name).length, pixel: queue.filter(call => call[0] === 'track' && call[1] === pixelName).length,
      order: consent('default') >= 0 && consent('default') < consent('update') && consent('update') < event };
  }, [ga4, pixel]);
}

test('view_item and purchase reach dataLayer and the pixel on every full load', async ({ page }) => {
  test.setTimeout(240_000);
    // The vendor libraries stay away, so the queue of the loader snippet keeps what the shop sent.
    await page.route(/googletagmanager\.com|connect\.facebook\.net/, route => route.fulfill({ contentType: 'application/javascript', body: '' }));
    await acceptAllCookies(page);
    const item = await product('tracked');
    await supabaseAdmin.from('user_product_access').insert({ user_id: buyer.userId, product_id: item.id });
    const other = await product('tracked-view');
    await page.goto('/pl');
    await setAuthSession(page, buyer.email, buyer.password);
    const seen: Record<string, number[]> = { viewLayer: [], viewPixel: [], buyLayer: [], buyPixel: [], ordered: [] };
    for (let i = 0; i < 10; i++) {
      for (const [path, ga4, pixel, key] of [[`/pl/checkout/${other.slug}`, 'view_item', 'ViewContent', 'view'], [`/pl/p/${item.slug}/payment-status`, 'purchase', 'Purchase', 'buy']]) {
        await page.goto(path, { waitUntil: 'load' });
        await page.waitForTimeout(2500);
        const result = await delivered(page, ga4, pixel);
        seen[`${key}Layer`].push(result.layer);
        seen[`${key}Pixel`].push(result.pixel);
        seen.ordered.push(Number(result.order));
      }
    }
    console.log('tracking delivery', JSON.stringify(seen));
    const ten = Array(10).fill(1);
    expect(seen).toEqual({ viewLayer: ten, viewPixel: ten, buyLayer: ten, buyPixel: ten, ordered: Array(20).fill(1) });
});
