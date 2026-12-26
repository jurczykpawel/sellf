/**
 * The honest buyer's two roads: a free product by the mailed link, and a tip jar (price 0, minimum 5)
 * paid through the checkout from the minimum up.
 */
import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { acceptAllCookies } from './helpers/consent';
import { waitForEmail, openMagicLink, extractMagicLink } from './helpers/mailpit';
import { waitForHydration } from './helpers/hydration';

const admin = createClient(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const products: string[] = [];

async function product(fields: Record<string, unknown>) {
  const slug = `free-min-${crypto.randomUUID().slice(0, 12)}`;
  const { data, error } = await admin.from('products').insert({ name: slug, slug, price: 0, currency: 'PLN', is_active: true, ...fields }).select('id, slug').single();
  if (error) throw error;
  products.push(data.id);
  return data;
}

test.afterAll(async () => {
  await admin.from('user_product_access').delete().in('product_id', products);
  await admin.from('products').delete().in('id', products);
});

test('a free product is given by the mailed link', async ({ page }) => {
  await acceptAllCookies(page);
  const free = await product({});
  const email = `free-min-${crypto.randomUUID()}@example.com`;
  await page.goto(`/en/checkout/${free.slug}`);
  const field = page.locator('#email');
  await waitForHydration(field);
  await field.fill(email);
  const terms = page.getByRole('checkbox').first();
  if (await terms.count()) await terms.check();
  const submit = page.getByRole('button', { name: /access|magic link/i }).first();
  await expect(submit).toBeEnabled({ timeout: 30000 });
  await submit.click();

  const mail = await waitForEmail(email);
  await openMagicLink(page, extractMagicLink(mail.HTML!)!);
  await expect(page).toHaveURL(new RegExp(`/p/${free.slug}`), { timeout: 30000 });
  const userId = (await admin.rpc('find_user_id_by_email', { p_email: email })).data;
  await expect.poll(async () => (await admin.from('user_product_access').select('id').eq('user_id', userId).eq('product_id', free.id)).data?.length, { timeout: 15000 }).toBe(1);
});

test('a tip jar is paid at the checkout from its minimum up', async ({ page }) => {
  await acceptAllCookies(page);
  const tip = await product({ allow_custom_price: true, custom_price_min: 5, show_price_presets: false });
  const amounts: number[] = [];
  page.on('response', async (response) => {
    if (!response.url().includes('/api/create-payment-intent')) return;
    const body = JSON.parse(response.request().postData() || '{}');
    if (response.ok()) amounts.push(body.customAmount);
  });
  await page.goto(`/en/checkout/${tip.slug}?amount=3`);
  await expect(page.getByText(/at least|minimum/i).first()).toBeVisible({ timeout: 30000 });
  expect(amounts).toEqual([]);

  const under = await page.request.post('/api/create-payment-intent', { data: { productId: tip.id } });
  expect(under.status()).toBe(400);

  await page.goto(`/en/checkout/${tip.slug}?amount=5`);
  const email = page.locator('input[type="email"]').first();
  await waitForHydration(email);
  await email.fill(`tip-${crypto.randomUUID()}@example.com`);
  await email.blur();
  await expect.poll(() => amounts.at(-1), { timeout: 45000 }).toBe(5);
});
