/** W429c: after a successful payment the checkout tab keeps no copy of the guest's address, whether the
 * buyer lands on the status page or is sent on to a one-time offer. */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test, startNativeCheckout } from './helpers/checkout-intent';
import { supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { declineLinkSignup } from './helpers/stripe-link';

const run = randomUUID().slice(0, 8);
const products: string[] = [];
const offers: string[] = [];
test.afterEach(async () => {
  for (const id of offers.splice(0)) await supabaseAdmin.from('oto_offers').delete().eq('id', id);
  for (const id of products.splice(0)) {
    await supabaseAdmin.from('payment_transactions').delete().eq('product_id', id);
    await supabaseAdmin.from('guest_purchases').delete().eq('product_id', id);
    await supabaseAdmin.from('products').delete().eq('id', id);
  }
});

async function product(name: string) {
  const { data, error } = await supabaseAdmin.from('products').insert({ name: `${name} ${run}`, slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${run}`, price: 19, currency: 'PLN', is_active: true, vat_exempt: true }).select('id,slug').single();
  if (error) throw error;
  products.push(data.id);
  return data;
}

async function payAsGuest(page: Page, slug: string, address: string) {
  await acceptAllCookies(page);
  await page.goto(`/en/checkout/${slug}`);
  await startNativeCheckout(page);
  await page.locator('#checkoutEmail').fill(address);
  await page.locator('#checkoutEmail').blur();
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('sellf:checkout-email:')))).not.toEqual([]);
  const fullName = page.getByRole('textbox', { name: 'Full Name' });
  if (await fullName.count()) await fullName.fill('Remember Buyer');
  const frame = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await frame.locator('input[name=number]').fill('4242424242424242');
  await frame.locator('input[name=expiry]').fill('12 / 34');
  await frame.locator('input[name=cvc]').fill('123');
  await declineLinkSignup(frame);
  const country = frame.locator('select[name=country]');
  if (await country.count()) await country.selectOption('PL');
  const terms = page.getByRole('checkbox', { name: /I agree/ });
  if (await terms.count()) await terms.check();
  const pay = page.getByRole('button', { name: /^Pay / });
  await expect(pay).toBeEnabled({ timeout: 30000 });
  await pay.click({ timeout: 30000 });
}

const remembered = (page: Page) => page.evaluate(() => Object.keys(sessionStorage).filter(k => k.startsWith('sellf:checkout-email:')));

test('without a one-time offer the address is gone after the purchase @W429', async ({ page }) => {
  test.setTimeout(240000);
  const source = await product('Plain');
  await payAsGuest(page, source.slug, `plain-${run}@example.com`);
  await page.waitForURL(/payment-status/, { timeout: 120000 });
  expect(await remembered(page)).toEqual([]);
});

test('with a one-time offer the address is gone too @W429', async ({ page }) => {
  test.setTimeout(240000);
  const source = await product('Source');
  const offer = await product('Offer');
  const { data, error } = await supabaseAdmin.from('oto_offers').insert({ source_product_id: source.id, oto_product_id: offer.id, discount_type: 'percentage', discount_value: 30, duration_minutes: 15, is_active: true }).select('id').single();
  if (error) throw error;
  offers.push(data.id);
  await payAsGuest(page, source.slug, `oto-${run}@example.com`);
  await page.waitForURL(new RegExp(`/checkout/${offer.slug}`), { timeout: 120000 });
  expect(await remembered(page)).toEqual([]);
});
