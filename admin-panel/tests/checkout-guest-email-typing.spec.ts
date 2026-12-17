/**
 * A guest types on the checkout key by key. W449: the e-mail stays an editable field on a checkout with an order profile.
 * W456: a new Stripe session arriving while the guest types takes no letter, focus or ticked box away.
 */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test, startNativeCheckout } from './helpers/checkout-intent';
import { createTestAdmin, supabaseAdmin } from './helpers/admin-auth';
import { readCheckoutTerms, restoreCheckoutTerms, setCheckoutTerms } from './helpers/checkout-settings';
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

async function product(withProfile: boolean, extra: object = {}) {
  const { data, error } = await supabaseAdmin.from('products').insert({
    name: `Typing ${run}`, slug: `typing-${randomUUID()}`, price: 19, currency: 'PLN', is_active: true, vat_exempt: true,
    ...(withProfile ? { checkout_profile: profile } : {}), ...extra,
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

/** Hold the next new Stripe session until released; resolves `mounted` once the page shows its payment fields. */
async function holdNextSession(page: Page) {
  const iframe = page.locator('iframe[src*="elements-inner-payment"]');
  await expect(iframe).toBeVisible({ timeout: 60000 });
  const before = await iframe.getAttribute('name');
  let release!: () => void, requested!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const pending = new Promise<void>(resolve => { requested = resolve; });
  let id = '';
  await page.route('**/api/create-payment-intent', async route => {
    if (route.request().postDataJSON().expireOnly) return route.continue();
    const response = await route.fetch();
    expect(response.status(), await response.text()).toBe(200);
    id = (await response.json()).checkoutSessionId;
    sessions.add(id);
    requested();
    await gate;
    await route.fulfill({ response });
  });
  return {
    pending,
    async release() {
      release();
      await expect.poll(() => iframe.getAttribute('name'), { timeout: 60000 }).not.toBe(before);
      await page.unroute('**/api/create-payment-intent');
      return id;
    },
  };
}

/** Open the checkout again with an address this tab remembers, so the first Stripe session is created with it. */
async function openRemembered(page: Page, slug: string, address: string) {
  await open(page, slug);
  await page.locator('#checkoutEmail').fill(address);
  await page.locator('#checkoutEmail').blur();
  await page.reload();
  sessions.add((await (await startNativeCheckout(page)).json()).checkoutSessionId);
  await expect(page.locator('#checkoutEmail')).toHaveValue(address, { timeout: 60000 });
}

test.describe('a new Stripe session while the guest types @W456', () => {
  test.use({ actionTimeout: 30000 });
  let admin: Awaited<ReturnType<typeof createTestAdmin>>;
  let savedTerms: boolean | null;
  test.beforeAll(async ({ browser }) => {
    admin = await createTestAdmin('w456-typing');
    savedTerms = await readCheckoutTerms();
    const page = await browser.newPage();
    try { await setCheckoutTerms(page, admin, true); } finally { await page.close(); }
  });
  test.afterAll(async ({ browser }) => {
    try { await restoreCheckoutTerms(browser, admin, savedTerms); } finally { await admin.cleanup(); }
  });

  test('event: the address typed while a quantity change opens a new session stays whole', async ({ page }) => {
    test.setTimeout(240000);
    const address = `stripe-event-typing-${run}@example.com`;
    const { id, slug } = await product(false, { event_mode: true, checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 5, mode: 'checkout' }, { id: 'phone', required: true }] } });
    const event = await supabaseAdmin.from('product_sessions').insert({ product_id: id, starts_at: '2099-06-01T12:00:00Z', title: 'June', capacity: 60 }).select('id').single();
    if (event.error) throw event.error;
    expect((await supabaseAdmin.from('product_price_tiers').insert({ session_id: event.data.id, price: 47, sort: 0 })).error).toBeNull();
    await open(page, `${slug}?email=${encodeURIComponent(`link-${run}@example.com`)}`);
    const terms = page.getByRole('checkbox', { name: /I agree/ });
    await terms.check();
    const session = await holdNextSession(page);
    await page.getByRole('button', { name: 'Increase quantity' }).click();
    await session.pending;
    const field = page.locator('#checkoutEmail');
    await field.fill('');
    await field.pressSequentially(address.slice(0, 7), { delay: 20 });
    await session.release();
    await page.keyboard.type(address.slice(7), { delay: 20 });
    await expect(field).toHaveValue(address);
    await expect(field).toBeFocused();
    await expect(terms).toBeChecked();
  });

  test('plain checkout: the name typed while a corrected address opens a new session stays whole', async ({ page }) => {
    test.setTimeout(240000);
    const corrected = `name-right-${run}@example.com`;
    await openRemembered(page, (await product(false)).slug, `name-wrong-${run}@example.com`);
    const terms = page.getByRole('checkbox', { name: /I agree/ });
    await terms.check();
    const invoice = page.getByRole('checkbox', { name: 'I want a company invoice', exact: true });
    await invoice.check();
    const session = await holdNextSession(page);
    const field = page.locator('#checkoutEmail');
    await field.fill('');
    await field.pressSequentially(corrected, { delay: 20 });
    await page.keyboard.press('Tab');
    const name = page.locator('#fullName');
    await page.keyboard.type('Anna ', { delay: 20 });
    await session.pending;
    await page.keyboard.type('Maria ', { delay: 20 });
    const reopened = await session.release();
    await page.keyboard.type('Kowalska', { delay: 20 });
    await expect(name).toHaveValue('Anna Maria Kowalska');
    await expect(name).toBeFocused();
    await expect(field).toHaveValue(corrected);
    await expect(terms).toBeChecked();
    await expect(invoice).toBeChecked();
    await invoice.uncheck();
    await pay(page, false);
    expect(await stripeEmail(reopened)).toBe(corrected);
    const { data: order } = await supabaseAdmin.from('payment_transactions').select('customer_email').eq('session_id', reopened).single();
    expect(order?.customer_email).toBe(corrected);
  });

  test('order profile: an address finished while its first correction opens a new session stays whole', async ({ page }) => {
    test.setTimeout(240000);
    const address = `profile-${run}@example.com`;
    await openRemembered(page, (await product(true)).slug, `profile-wrong-${run}@example.com`);
    const terms = page.getByRole('checkbox', { name: /I agree/ });
    await terms.check();
    const session = await holdNextSession(page);
    const field = page.locator('#checkoutEmail');
    // Leaving the field with "….co" opens a session for it; the guest comes back and adds the missing letter.
    await field.fill(address.slice(0, -1));
    await page.locator('#phone').pressSequentially('500100', { delay: 20 });
    await session.pending;
    await field.press('End');
    await session.release();
    await page.keyboard.type('m', { delay: 20 });
    await expect(field).toHaveValue(address);
    await expect(field).toBeFocused();
    await expect(page.locator('#phone')).toHaveValue('500100');
    await expect(terms).toBeChecked();
    const last = page.waitForResponse(r => r.url().includes('/api/create-payment-intent') && r.request().postDataJSON()?.email === address);
    await field.blur();
    const final = (await (await last).json()).checkoutSessionId as string;
    sessions.add(final);
    await expect(page.locator(`[data-checkout-session-id="${final}"]`)).toBeVisible({ timeout: 60000 });
    await pay(page, true);
    expect(await stripeEmail(final)).toBe(address);
  });
});
