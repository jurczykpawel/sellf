/** A free product with an after-purchase address: the signed-in buyer lands there after the countdown. */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { test } from './helpers/checkout-intent';
import { loginAsAdmin, supabaseAdmin } from './helpers/admin-auth';

const run = randomUUID().slice(0, 8);
const email = `free-redirect-${run}@example.com`, password = `Pw-${run}-9x!`;
let productId = '', userId = '';

test.beforeAll(async () => {
  const user = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (user.error) throw user.error;
  userId = user.data.user.id;
  const { data, error } = await supabaseAdmin.from('products').insert({ name: `Free redirect ${run}`, slug: `free-redirect-${run}`, price: 0, currency: 'PLN', is_active: true,
    success_redirect_url: `/about?from=free-${run}` }).select('id').single();
  if (error) throw error;
  productId = data.id;
});
test.afterAll(async () => {
  await supabaseAdmin.from('user_product_access').delete().eq('product_id', productId);
  await supabaseAdmin.from('products').delete().eq('id', productId);
  await supabaseAdmin.auth.admin.deleteUser(userId);
});

test('claiming a free product follows its after-purchase address', async ({ page }) => {
  await loginAsAdmin(page, email, password);
  await page.goto(`/en/checkout/free-redirect-${run}`);
  await page.getByRole('button', { name: /Get Free Access|Get Access Now/ }).click();
  await page.waitForURL(new RegExp(`/about\\?from=free-${run}`), { timeout: 60000 });
  expect(page.url()).toContain(`from=free-${run}`);
});
