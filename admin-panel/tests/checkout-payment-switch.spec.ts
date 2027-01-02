/** A started card payment is settled before the same tab orders again: by transfer or after signing in. */
import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { test, startNativeCheckout, clickNativeCheckoutPay } from './helpers/checkout-intent';
import { createTestUser, setAuthSession, supabaseAdmin as db } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { clearPaidCheckout, testStripe } from './helpers/stripe-test-events';
import { declineLinkSignup } from './helpers/stripe-link';
import { transferPlacement } from './helpers/transfer-placement';

let product: { id: string; slug: string };
let bankConfig: unknown;
const sessions = new Set<string>();
const users: Array<() => Promise<void>> = [];

test.beforeEach(async () => {
  bankConfig = (await db.from('bank_transfer_config').select('*').single().throwOnError()).data;
  await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: 'Test shop',
    bank_account_number: 'PL61109010140000071219812874' }).eq('id', (bankConfig as { id: number }).id).throwOnError();
});
test.afterEach(async () => {
  if (bankConfig) await db.from('bank_transfer_config').upsert(bankConfig as never).throwOnError();
});
test.beforeEach(async () => {
  const slug = `payment-switch-${randomUUID()}`;
  product = (await db.from('products').insert({ slug, name: 'Payment switch', price: 19, currency: 'PLN', is_active: true, vat_exempt: true,
    checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] },
  }).select('id,slug').single().throwOnError()).data!;
});
test.afterEach(async () => {
  const stripe = testStripe();
  for (const id of sessions) {
    if ((await stripe.checkout.sessions.retrieve(id)).status === 'open') await stripe.checkout.sessions.expire(id);
    await clearPaidCheckout(id);
  }
  sessions.clear();
  await db.from('payment_transactions').delete().eq('product_id', product.id).throwOnError();
  await db.from('products').delete().eq('id', product.id).throwOnError();
  for (const cleanup of users.splice(0)) await cleanup();
});

async function openCardPayment(page: Page, email: string): Promise<string> {
  await acceptAllCookies(page);
  await page.goto(`/en/checkout/${product.slug}?email=${email}`);
  const id: string = (await (await startNativeCheckout(page)).json()).checkoutSessionId;
  sessions.add(id);
  return id;
}

async function fillBuyer(page: Page) {
  await page.locator('[id="buyer.first_name"]').fill('Anna');
  await page.locator('[id="buyer.last_name"]').fill('Switch');
  for (const box of await page.locator('input[type=checkbox][required]').all()) if (await box.isVisible() && !await box.isChecked()) await box.check();
}

/** Pay with a card that waits for the bank, and leave the payment there. */
async function startBankApproval(page: Page, sessionId: string) {
  await fillBuyer(page);
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name=number]').fill('4000002760003184');
  await card.locator('input[name=expiry]').fill('1234');
  await card.locator('input[name=cvc]').fill('123');
  await declineLinkSignup(card);
  await clickNativeCheckoutPay(page);
  await expect.poll(async () => {
    const session = await testStripe().checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] });
    return typeof session.payment_intent === 'object' ? session.payment_intent?.status : null;
  }, { timeout: 60000 }).toBe('requires_action');
}

async function orderByTransfer(page: Page) {
  await page.getByRole('radio', { name: /Traditional bank transfer/ }).check();
  await fillBuyer(page);
  const submit = page.getByRole('button', { name: 'Order with obligation to pay' });
  await expect(submit).toBeEnabled({ timeout: 30000 });
  return transferPlacement<{ orderId?: string; code?: string }>(page, () => submit.click());
}

const orders = async () => (await db.from('payment_transactions').select('session_id,status').eq('product_id', product.id).throwOnError()).data!;

test('a transfer after a reload closes the unpaid card session and places one order', async ({ page }) => {
  test.setTimeout(180000);
  const id = await openCardPayment(page, `switch-${randomUUID()}@example.com`);
  await page.reload();
  const placed = await orderByTransfer(page);
  expect(placed.status).toBe(200);
  await expect(page).toHaveURL(new RegExp(`/order/${placed.body.orderId}/transfer`));
  expect((await testStripe().checkout.sessions.retrieve(id)).status).toBe('expired');
  expect((await orders()).filter(order => order.status !== 'abandoned')).toEqual([expect.objectContaining({ status: 'awaiting_payment' })]);
  expect(await page.evaluate(slug => sessionStorage.getItem(`sellf:checkout-session:${slug}`), product.slug)).toBeNull();
});

test('a transfer while the card payment waits for the bank shows the payment check', async ({ page }) => {
  test.setTimeout(180000);
  const id = await openCardPayment(page, `waiting-${randomUUID()}@example.com`);
  await startBankApproval(page, id);
  await page.reload();
  expect((await orderByTransfer(page)).status).toBe(409);
  await expect(page.getByRole('heading', { name: 'Checking your payment' })).toBeVisible();
  expect(await orders()).toEqual([{ session_id: id, status: 'pending' }]);
});

test('signing in during a card payment opens no second session', async ({ page }) => {
  test.setTimeout(180000);
  const buyer = await createTestUser('switch-buyer');
  users.push(buyer.cleanup);
  const id = await openCardPayment(page, buyer.email);
  await startBankApproval(page, id);
  await setAuthSession(page, buyer.email, buyer.password);
  await page.goto(`/en/checkout/${product.slug}`);
  const online = page.locator('input[name=payment-method][value=online]');
  await online.check();
  await expect(page.getByRole('heading', { name: 'Checking your payment' })).toBeVisible({ timeout: 60000 });
  expect(await orders()).toEqual([{ session_id: id, status: 'pending' }]);
});

test('signing in replaces the unpaid guest session with one for the account', async ({ page }) => {
  test.setTimeout(180000);
  const buyer = await createTestUser('switch-buyer');
  users.push(buyer.cleanup);
  const id = await openCardPayment(page, buyer.email);
  await setAuthSession(page, buyer.email, buyer.password);
  await page.goto(`/en/checkout/${product.slug}`);
  const next: string = (await (await startNativeCheckout(page)).json()).checkoutSessionId;
  sessions.add(next);
  expect(next).not.toBe(id);
  const stripe = testStripe();
  expect((await stripe.checkout.sessions.retrieve(id)).status).toBe('expired');
  expect((await stripe.checkout.sessions.retrieve(next)).metadata?.user_id).toBe(buyer.userId);
});

test('a signed-in buyer can check the pending payment after clearing tab storage', async ({ page }) => {
  test.setTimeout(180000);
  const buyer = await createTestUser('switch-buyer');
  users.push(buyer.cleanup);
  await page.goto('/en/login');
  await setAuthSession(page, buyer.email, buyer.password);
  const id = await openCardPayment(page, buyer.email);
  await startBankApproval(page, id);
  await page.addInitScript(() => sessionStorage.clear());
  await page.reload();
  const sent = page.waitForRequest(request => request.url().endsWith('/api/orders/bank-transfer'));
  const answered = await orderByTransfer(page);
  expect((await sent).postDataJSON().cardSession).toBeUndefined();
  expect(answered).toMatchObject({ status: 409, body: { code: 'CHECKOUT_PAYMENT_ACTION', cardSession: { clientSecret: id } } });
  await expect(page.getByRole('heading', { name: 'Checking your payment' })).toBeVisible();
  expect(await orders()).toEqual([{ session_id: id, status: 'pending' }]);
});

test('a signed-in buyer ordering a transfer right after a reload sends the started card payment', async ({ page }) => {
  test.setTimeout(180000);
  const buyer = await createTestUser('switch-buyer');
  users.push(buyer.cleanup);
  await page.goto('/en/login');
  await setAuthSession(page, buyer.email, buyer.password);
  const id = await openCardPayment(page, buyer.email);
  await startBankApproval(page, id);
  await page.reload();
  const sent = page.waitForRequest(request => request.url().endsWith('/api/orders/bank-transfer'));
  const answered = await orderByTransfer(page);
  expect((await sent).postDataJSON().cardSession.clientSecret).toContain(`${id}_secret_`);
  expect(answered.status).toBe(409);
  await expect(page.getByRole('heading', { name: 'Checking your payment' })).toBeVisible();
  expect(await orders()).toEqual([{ session_id: id, status: 'pending' }]);
});

test('a second browser of the same account follows the payment that waits for the bank', async ({ page, browser }) => {
  test.setTimeout(180000);
  const buyer = await createTestUser('switch-buyer');
  users.push(buyer.cleanup);
  await page.goto('/en/login');
  await setAuthSession(page, buyer.email, buyer.password);
  const id = await openCardPayment(page, buyer.email);
  await startBankApproval(page, id);
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    await acceptAllCookies(other);
    await other.goto('/en/login');
    await setAuthSession(other, buyer.email, buyer.password);
    await other.goto(`/en/checkout/${product.slug}`);
    await other.locator('input[name=payment-method][value=online]').check();
    await expect(other.getByRole('heading', { name: 'Checking your payment' })).toBeVisible({ timeout: 60000 });
    expect(await orders()).toEqual([{ session_id: id, status: 'pending' }]);

    await other.getByRole('button', { name: 'Start over' }).click();
    await expect.poll(async () => (await testStripe().checkout.sessions.retrieve(id)).status, { timeout: 60000 }).toBe('expired');
    await expect.poll(async () => {
      const open = (await orders()).filter(order => order.status === 'pending');
      open.forEach(order => sessions.add(order.session_id!));
      return open.length === 1 && open[0].session_id !== id;
    }, { timeout: 60000 }).toBe(true);
  } finally {
    await context.close();
  }
});
