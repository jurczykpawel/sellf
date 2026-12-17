/** W449: a guest types the e-mail key by key on a checkout with an order profile; the field stays a field. */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test, startNativeCheckout } from './helpers/checkout-intent';
import { supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { declineLinkSignup } from './helpers/stripe-link';
import { clearPaidCheckout, testStripe } from './helpers/stripe-test-events';

const run = randomUUID().slice(0, 8);
const products: string[] = [];
const sessions = new Set<string>();
const profile = { v: 1, modules: [{ id: 'phone', required: true }] };

test.afterEach(async () => {
  const stripe = testStripe();
  for (const id of sessions) {
    const session = await stripe.checkout.sessions.retrieve(id);
    if (session.status === 'open') await stripe.checkout.sessions.expire(id);
    await clearPaidCheckout(id);
  }
  sessions.clear();
  for (const id of products.splice(0)) {
    await supabaseAdmin.from('payment_transactions').delete().eq('product_id', id);
    await supabaseAdmin.from('guest_purchases').delete().eq('product_id', id);
    await supabaseAdmin.from('products').delete().eq('id', id);
  }
});

async function product(withProfile: boolean) {
  const { data, error } = await supabaseAdmin.from('products').insert({
    name: `Typing ${run}`, slug: `typing-${randomUUID()}`, price: 19, currency: 'PLN', is_active: true, vat_exempt: true,
    ...(withProfile ? { checkout_profile: profile } : {}),
  }).select('id,slug').single();
  if (error) throw error;
  products.push(data.id);
  return data;
}

async function open(page: Page, slug: string, locale = 'en') {
  await acceptAllCookies(page);
  await page.goto(`/${locale}/checkout/${slug}`);
  const response = await startNativeCheckout(page);
  const id = (await response.json()).checkoutSessionId as string;
  sessions.add(id);
  return id;
}

async function pay(page: Page, withProfile: boolean) {
  if (withProfile) await page.locator('#phone').fill('500100200');
  const fullName = page.getByRole('textbox', { name: 'Full Name' });
  if (await fullName.count()) await fullName.fill('Typing Buyer');
  const frame = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await frame.locator('input[name=number]').fill('4242424242424242');
  await frame.locator('input[name=expiry]').fill('12 / 34');
  await frame.locator('input[name=cvc]').fill('123');
  await declineLinkSignup(frame);
  const country = frame.locator('select[name=country]');
  if (await country.count()) await country.selectOption('PL');
  const terms = page.getByRole('checkbox', { name: /I agree/ });
  if (await terms.count()) await terms.check();
  const button = page.getByRole('button', { name: /^Pay / });
  await expect(button).toBeEnabled({ timeout: 30000 });
  await button.click({ timeout: 30000 });
  await page.waitForURL(/payment-status/, { timeout: 120000 });
}

async function stripeEmail(sessionId: string) {
  const session = await testStripe().checkout.sessions.retrieve(sessionId);
  return session.customer_details?.email ?? session.customer_email;
}

for (const withProfile of [true, false]) {
  test(`guest types the address key by key and pays, ${withProfile ? 'with an order profile' : 'plain checkout'} @W449`, async ({ page }) => {
    test.setTimeout(240000);
    const address = `typed-${run}@example.com`;
    const session = await open(page, (await product(withProfile)).slug);
    const field = page.locator('#checkoutEmail');
    await field.click();
    await field.pressSequentially(address, { delay: 20 });
    await expect(field).toHaveValue(address);
    await expect(field).toBeFocused();
    await field.blur();
    await expect(field).toHaveValue(address);
    await pay(page, withProfile);
    expect(await stripeEmail(session)).toBe(address);
  });
}

test('a remembered address is a field the guest can correct @W449', async ({ page }) => {
  test.setTimeout(240000);
  const first = `wrong-${run}@example.com`;
  const corrected = `right-${run}@example.com`;
  const { slug } = await product(true);
  await open(page, slug);
  await page.locator('#checkoutEmail').fill(first);
  await page.locator('#checkoutEmail').blur();
  await page.reload();
  const session = (await (await startNativeCheckout(page)).json()).checkoutSessionId as string;
  sessions.add(session);
  const field = page.locator('#checkoutEmail');
  await expect(field).toHaveValue(first, { timeout: 60000 });
  await field.fill('');
  await field.pressSequentially(corrected, { delay: 20 });
  await expect(field).toHaveValue(corrected);
  const iframe = page.locator('iframe[src*="elements-inner-payment"]');
  const before = await iframe.getAttribute('name');
  const reopening = page.waitForResponse(r => r.url().includes('/api/create-payment-intent') && r.request().method() === 'POST');
  await field.blur();
  await expect(field).toHaveValue(corrected);
  const reopened = await reopening;
  expect(reopened.status()).toBe(200);
  const second = (await reopened.json()).checkoutSessionId as string;
  sessions.add(second);
  await expect.poll(() => iframe.getAttribute('name')).not.toBe(before);
  await pay(page, true);
  expect(await stripeEmail(second)).toBe(corrected);
});

test('too many saves is explained as "try again in a minute" @W449', async ({ page }) => {
  test.setTimeout(240000);
  await open(page, (await product(true)).slug, 'pl');
  await page.locator('#checkoutEmail').fill(`limit-${run}@example.com`);
  await page.locator('#phone').fill('500100200');
  await page.route('**/api/update-payment-metadata', route => route.fulfill({ status: 429, headers: { 'Retry-After': '60' }, json: { success: false, error: 'Too many requests. Please try again later.' } }));
  const terms = page.getByRole('checkbox', { name: /Zgadzam|Akceptuję/ });
  if (await terms.count()) await terms.check();
  const button = page.getByRole('button', { name: /^Zapłać/ });
  await expect(button).toBeEnabled({ timeout: 30000 });
  await button.click();
  await expect(page.getByRole('alert').filter({ hasText: /za dużo prób, spróbuj ponownie za minutę/i })).toBeVisible();
});
