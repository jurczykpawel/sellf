/** W429-13: a guest's typed e-mail survives a refresh of the checkout tab (and stays out of the URL). */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { test, startNativeCheckout } from './helpers/checkout-intent';
import { supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { clearPaidCheckout, testStripe } from './helpers/stripe-test-events';

let product: { id: string; slug: string };
const sessions = new Set<string>();
test.beforeEach(async () => {
  const { data, error } = await supabaseAdmin.from('products').insert({ slug: `remembered-email-${randomUUID()}`, name: 'Remembered email', price: 19, currency: 'PLN', is_active: true, vat_exempt: true }).select('id,slug').single();
  if (error) throw error;
  product = data;
});
test.afterEach(async () => {
  const stripe = testStripe();
  for (const id of sessions) {
    const session = await stripe.checkout.sessions.retrieve(id);
    if (session.status === 'open') await stripe.checkout.sessions.expire(id);
    await clearPaidCheckout(id);
  }
  sessions.clear();
  if (product) await supabaseAdmin.from('products').delete().eq('id', product.id);
});

test('a refresh keeps the address the guest typed @W429', async ({ page }) => {
  test.setTimeout(180000);
  const address = `refresh-${randomUUID()}@example.com`;
  await acceptAllCookies(page);
  await page.goto(`/en/checkout/${product.slug}`);
  sessions.add((await (await startNativeCheckout(page)).json()).checkoutSessionId);
  await page.locator('#checkoutEmail').fill(address);
  await page.locator('#checkoutEmail').blur();
  await page.reload();
  await expect(page.locator('#checkoutEmail')).toHaveValue(address, { timeout: 60000 });
  expect(page.url()).not.toContain('email=');
});
