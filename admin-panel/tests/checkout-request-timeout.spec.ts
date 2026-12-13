/**
 * A checkout session request that outlives the browser's wait shows the translated checkout error
 * instead of the browser's own message.
 * @see src/app/[locale]/checkout/[slug]/components/PaidProductForm.tsx
 */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { supabaseAdmin as db } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { test } from './helpers/checkout-intent';

let product: { id: string; slug: string };
test.beforeEach(async () => {
  const { data, error } = await db.from('products').insert({ name: 'Slow session', slug: `slow-session-${randomUUID()}`, price: 49, currency: 'PLN', is_active: true, is_listed: true, vat_exempt: true }).select('id,slug').single();
  if (error) throw error;
  product = data!;
});
test.afterEach(async () => {
  await db.from('guest_purchases').delete().eq('product_id', product.id);
  await db.from('payment_transactions').delete().eq('product_id', product.id);
  await db.from('products').delete().eq('id', product.id);
});

for (const [locale, message] of [['en', 'Failed to create checkout session'], ['pl', 'Nie udało się utworzyć sesji płatności']] as const) {
  test(`${locale}: a session request the browser stops waiting for shows the checkout error`, async ({ page }) => {
    test.setTimeout(120_000);
    let held = false;
    let release: () => void = () => {};
    const released = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/create-payment-intent', async route => {
      // Every session request waits, also after a reload of the page by the dev server.
      if (route.request().postDataJSON()?.expireOnly) return route.continue();
      held = true;
      await released;
      await route.continue().catch(() => undefined);
    });
    await acceptAllCookies(page);
    await page.goto(`/${locale}/checkout/${product.slug}?email=slow-${randomUUID().slice(0, 8)}%40example.com`);
    const start = page.getByRole('button', { name: /^(Continue to payment|Przejdź do płatności)$/ });
    // The form either starts the session itself or waits for the buyer's click.
    await expect.poll(async () => held || await start.isVisible(), { timeout: 60_000 }).toBe(true);
    await expect(async () => {
      if (!held) await start.click({ timeout: 2_000 });
      expect(held).toBe(true);
    }).toPass({ timeout: 30_000 });
    await expect(page.getByText(message, { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/signal timed out|aborted/i)).toHaveCount(0);
    release();
  });
}
