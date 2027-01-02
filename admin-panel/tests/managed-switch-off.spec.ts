/**
 * The seller turns Managed Payments off (MP7): the settings screen lists the affected products and the product page
 * says the purchase is unavailable. The cases with a real payment are opt-in: MANAGED_SANDBOX=1 with sk_test_ keys of
 * an account that has Managed Payments; its Stripe events are read from the API and delivered to the local webhook
 * signed with STRIPE_WEBHOOK_SECRET, so the order of "switch off" and "webhook arrives" is exact.
 */
import { clickStripePay } from './helpers/checkout-intent';
import { expect, test, type Page } from '@playwright/test';
import Stripe from 'stripe';
import { createTestAdmin, loginAsAdmin, supabaseAdmin as db } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { STRIPE_API_VERSION } from '../src/lib/constants';

test.describe.configure({ mode: 'serial' });
const sandbox = process.env.MANAGED_SANDBOX === '1' && !!process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_');
const stamp = Date.now();
const DISABLED = { pl: 'Płatności za ten produkt są tymczasowo wyłączone. Spróbuj ponownie później.',
  en: 'Payments for this product are temporarily disabled. Please try again later.' };
const ids: string[] = [];
let owner: Awaited<ReturnType<typeof createTestAdmin>>;
let previous: Record<string, unknown>;
let product: { id: string; slug: string; name: string };

const shopSwitch = async (on: boolean) => {
  const { error } = await db.from('shop_config').update({ managed_payments_enabled: on, checkout_collect_terms: false }).not('id', 'is', null);
  if (error) throw error;
};
async function make(name: string) {
  const slug = `mp7-${name}-${stamp}`;
  const { data, error } = await db.from('products').insert({ slug, name: `MP7 ${name} ${stamp}`, price: 500, currency: 'PLN', is_active: true,
    description: 'Course', price_includes_vat: true, vat_exempt: true }).select('id,name').single();
  if (error) throw error;
  ids.push(data.id);
  const mode = await db.from('products').update({ sales_mode: 'managed', stripe_tax_code: 'txcd_20060258' }).eq('id', data.id);
  if (mode.error) throw mode.error;
  return { id: data.id as string, slug, name: data.name as string };
}

test.beforeAll(async () => {
  owner = await createTestAdmin('mp7-off');
  previous = (await db.from('shop_config').select('managed_payments_enabled,checkout_collect_terms').single()).data!;
  await shopSwitch(true);
  product = await make('course');
});

test.afterAll(async () => {
  await db.from('shop_config').update(previous).not('id', 'is', null);
  for (const table of ['user_product_access', 'guest_purchases', 'payment_transactions']) await db.from(table).delete().in('product_id', ids);
  await db.from('products').delete().in('id', ids);
  await owner.cleanup();
});

for (const [locale, width] of [['pl', 390], ['en', 1280]] as const) {
  test(`${locale} ${width}px: the settings screen lists what cannot be bought and leads to the fix`, async ({ page }) => {
    await shopSwitch(true);
    const own = await make(`panel-${locale}`);
    await shopSwitch(false);
    await loginAsAdmin(page, owner.email, owner.password);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/${locale}/dashboard/settings?tab=payments`);
    const list = page.getByTestId('managed-unavailable');
    await expect(list.getByRole('link', { name: own.name })).toBeVisible({ timeout: 30_000 });
    if (process.env.MANAGED_SHOTS) await list.screenshot({ path: `${process.env.MANAGED_SHOTS}/panel-${locale}-${width}.png` });
    await list.getByRole('link', { name: own.name }).click();
    await expect(page.getByText(locale === 'pl' ? /Managed Payments jest wyłączone w ustawieniach sklepu/ : /Managed Payments is turned off in the shop settings/))
      .toBeVisible({ timeout: 30_000 });
    await expect(page.locator('input[name="sales_mode"]').first()).toBeEnabled();
  });
}

test('the list disappears once the switch is saved on', async ({ page }) => {
  await shopSwitch(false);
  await loginAsAdmin(page, owner.email, owner.password);
  await page.goto('/pl/dashboard/settings?tab=payments');
  await expect(page.getByTestId('managed-unavailable')).toBeVisible({ timeout: 30_000 });
  const section = page.getByRole('region', { name: 'Tryb płatności' });
  await section.getByRole('checkbox').check();
  await section.getByRole('button', { name: 'Zapisz' }).click();
  await expect(section.getByText('Zapisano.')).toBeVisible();
  await expect(page.getByTestId('managed-unavailable')).toHaveCount(0);
});

async function proceed(page: Page, locale: 'pl' | 'en', slug = product.slug, email = `mp7-${stamp}@example.com`) {
  await acceptAllCookies(page);
  await page.goto(`/${locale}/p/${slug}`);
  const button = page.getByRole('button', { name: locale === 'pl' ? 'Przejdź do płatności' : 'Proceed to payment' });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await page.locator('#managed-email').fill(email);
  // The storefront can still show the terms from the preceding shop configuration.
  const terms = page.locator('#terms-checkbox');
  if (await terms.count()) await terms.check({ force: true });
  await button.click();
}

for (const [locale, width] of [['pl', 390], ['en', 1280]] as const) {
  test(`${locale} ${width}px: the product page says the purchase is unavailable`, async ({ page }) => {
    await shopSwitch(false);
    await page.setViewportSize({ width, height: 900 });
    await proceed(page, locale);
    await expect(page.getByText(DISABLED[locale])).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('managed-payment')).toHaveCount(0);
    if (process.env.MANAGED_SHOTS) await page.screenshot({ path: `${process.env.MANAGED_SHOTS}/page-off-${locale}-${width}.png`, fullPage: true });
  });
}

test.describe('with a real sandbox payment', () => {
  test.skip(!sandbox, 'Needs the Managed Payments sandbox');
  const stripe = () => new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: STRIPE_API_VERSION });

  /** The newest event of a type about one object, delivered to the local webhook as Stripe would. */
  async function deliver(page: Page, type: string, matches: (object: Record<string, unknown>) => boolean) {
    let event: Stripe.Event | undefined;
    await expect.poll(async () => {
      event = (await stripe().events.list({ type, limit: 20 })).data.find(e => matches(e.data.object as unknown as Record<string, unknown>));
      return !!event;
    }, { timeout: 60_000, intervals: [3000] }).toBe(true);
    const payload = JSON.stringify(event);
    const signature = stripe().webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
    const response = await page.request.post('/api/webhooks/stripe', { data: payload, headers: { 'content-type': 'application/json', 'stripe-signature': signature } });
    return response.status();
  }
  const order = async (id: string) => (await db.from('payment_transactions')
    .select('status,sales_mode,session_id,stripe_payment_intent_id,refunded_amount').eq('product_id', id).single()).data!;

  async function openFrame(page: Page, slug: string, email: string, card: string) {
    await proceed(page, 'pl', slug, email);
    const frame = page.frameLocator('[data-testid="managed-payment"] iframe').first();
    await expect(frame.locator('input').first()).toBeVisible({ timeout: 60_000 });
    const tile = frame.getByTestId('card-accordion-item-button');
    if (await tile.count()) await tile.click({ force: true });
    await frame.locator('#cardNumber').fill(card);
    await frame.locator('#cardExpiry').fill('12 / 34');
    await frame.locator('#cardCvc').fill('123');
    await frame.locator('#billingName').fill('Ada Test');
    const link = frame.locator('#enableStripePass');
    if (await link.count() && await link.isChecked()) await link.uncheck({ force: true });
    // Leaving as soon as Stripe answers keeps the status page out: only the webhook can settle the order.
    return async () => {
      const confirmed = page.waitForResponse(r => /\/payment_pages\/[^/]+\/confirm/.test(r.url()), { timeout: 60_000 });
      await clickStripePay(frame.getByTestId('hosted-payment-submit-button'));
      await confirmed;
      await page.goto('about:blank');
    };
  }
  const paidSession = async (id: string) => {
    const sessionId = (await order(id)).session_id!;
    await expect.poll(async () => (await stripe().checkout.sessions.retrieve(sessionId)).payment_status, { timeout: 90_000, intervals: [3000] }).toBe('paid');
    return stripe().checkout.sessions.retrieve(sessionId);
  };

  test('(a) a frame opened before the switch is paid after it, and (c) a later refund settles', async ({ page }) => {
    test.setTimeout(300_000);
    await shopSwitch(true);
    const own = await make('open-frame');
    const pay = await openFrame(page, own.slug, `mp7-a-${stamp}@example.test`, '4242424242424242');
    await shopSwitch(false);
    await pay();
    const session = await paidSession(own.id);
    expect((await order(own.id)).status).toBe('pending');
    expect(await deliver(page, 'checkout.session.completed', o => o.id === session.id)).toBe(200);
    expect(await order(own.id)).toMatchObject({ status: 'completed', sales_mode: 'managed' });
    expect((await db.from('guest_purchases').select('id').eq('product_id', own.id)).data).toHaveLength(1);

    const intent = session.payment_intent as string;
    await stripe().refunds.create({ payment_intent: intent });
    expect(await deliver(page, 'charge.refunded', o => o.payment_intent === intent)).toBe(200);
    expect(await order(own.id)).toMatchObject({ status: 'refunded', refunded_amount: 50000 });
    expect((await db.from('guest_purchases').select('id').eq('product_id', own.id)).data).toEqual([]);
  });

  test('(b) paid before the switch, the webhook arrives after it, and (c) a later dispute settles', async ({ page }) => {
    test.setTimeout(300_000);
    await shopSwitch(true);
    const own = await make('late-webhook');
    const pay = await openFrame(page, own.slug, `mp7-b-${stamp}@example.test`, '4000000000000259');
    await pay();
    const session = await paidSession(own.id);
    expect((await order(own.id)).status).toBe('pending');
    await shopSwitch(false);
    const intent = session.payment_intent as string;
    expect(await deliver(page, 'payment_intent.succeeded', o => o.id === intent)).toBe(200);
    expect(await deliver(page, 'checkout.session.completed', o => o.id === session.id)).toBe(200);
    // The dispute of this test card exists already, so fulfilment saves the order with it applied.
    expect(await order(own.id)).toMatchObject({ status: 'disputed', sales_mode: 'managed' });
    expect(await deliver(page, 'charge.dispute.created', o => o.payment_intent === intent)).toBe(200);

    const dispute = (await stripe().disputes.list({ payment_intent: intent })).data[0];
    await stripe().disputes.update(dispute.id, { evidence: { uncategorized_text: 'winning_evidence' }, submit: true });
    expect(await deliver(page, 'charge.dispute.closed', o => o.id === dispute.id)).toBe(200);
    expect(await order(own.id)).toMatchObject({ status: 'completed' });
    expect((await db.from('guest_purchases').select('id').eq('product_id', own.id)).data).toHaveLength(1);
  });
});
