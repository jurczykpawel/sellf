/**
 * "No, thanks" on every page opened as an after-purchase offer: purchase → offer → cheaper offer → purchase.
 * @see components/checkout-templates/OtoDeclineButton.tsx
 */
import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { test, startNativeCheckout } from './helpers/checkout-intent';
import { supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { declineLinkSignup } from './helpers/stripe-link';
import { deleteCoupons, deleteOtoOffersFor } from './helpers/db-cleanup';

const run = randomUUID().slice(0, 8);
const ids: string[] = [];
let savedBank: Record<string, unknown>;

async function product(label: string, price: number, extra: object = {}) {
  const { data, error } = await supabaseAdmin.from('products').insert({
    name: `Decline ${run} ${label}`, slug: `decline-${run}-${label}`, price, currency: 'PLN', is_active: true, vat_exempt: true, ...extra,
  }).select('id,slug,name').single();
  if (error) throw error;
  ids.push(data.id);
  return data;
}

async function offerOf(source: string, offer: string, extra: object = {}) {
  const { error } = await supabaseAdmin.from('oto_offers').insert({
    source_product_id: source, oto_product_id: offer, discount_type: 'fixed', discount_value: 50, duration_minutes: 30, is_active: true, ...extra,
  });
  if (error) throw error;
}

/** The offer address of a paid purchase, as the page after payment builds it. */
async function mintOffer(source: { id: string }, offer: { slug: string }) {
  const email = `decline-${randomUUID()}@example.com`;
  const { data: tx, error } = await supabaseAdmin.from('payment_transactions').insert({
    session_id: `cs_test_decline_${randomUUID().replaceAll('-', '')}`, product_id: source.id, customer_email: email, amount: 4900, currency: 'PLN', status: 'completed',
  }).select('id').single();
  if (error) throw error;
  const { data } = await supabaseAdmin.rpc('generate_oto_coupon', { source_product_id_param: source.id, customer_email_param: email, transaction_id_param: tx.id });
  const code = (data as { coupon_code: string }).coupon_code;
  return `/pl/checkout/${offer.slug}?oto=1&coupon=${code}&email=${encodeURIComponent(email)}`;
}

const decline = (page: Page) => page.getByTestId('oto-decline-button');

test.beforeAll(async () => {
  const { data } = await supabaseAdmin.from('bank_transfer_config').select('*').single();
  savedBank = data!;
  const { error } = await supabaseAdmin.from('bank_transfer_config').update({
    bank_transfer_enabled: true, bank_account_holder: 'Example workshops', bank_account_number: 'PL61109010140000071219812874',
  }).eq('id', true);
  if (error) throw error;
});

test.afterAll(async () => {
  if (savedBank) await supabaseAdmin.from('bank_transfer_config').upsert(savedBank);
  const { data: coupons } = await supabaseAdmin.from('coupons').select('id').overlaps('allowed_product_ids', ids);
  await deleteOtoOffersFor(supabaseAdmin, ids);
  await supabaseAdmin.from('payment_transactions').delete().in('product_id', ids);
  await supabaseAdmin.from('guest_purchases').delete().in('product_id', ids);
  if (coupons?.length) await deleteCoupons(coupons.map(c => c.id));
  await supabaseAdmin.from('products').delete().in('id', ids);
});

test.beforeEach(async ({ page }) => { await acceptAllCookies(page); });

test('purchase → offer 199 → no → cheaper offer 49 → no → the purchase', async ({ page }) => {
  test.setTimeout(240000);
  const source = await product('source', 49);
  const upsell = await product('upsell', 249);
  const cheaper = await product('cheaper', 99);
  await offerOf(source.id, upsell.id, { downsell_product_id: cheaper.id, downsell_discount_type: 'fixed', downsell_discount_value: 50, downsell_duration_minutes: 30 });

  await page.goto(`/en/checkout/${source.slug}`);
  await expect(decline(page)).toHaveCount(0);
  await startNativeCheckout(page);
  await page.locator('#checkoutEmail').fill(`decline-buyer-${run}@example.com`);
  await page.locator('#checkoutEmail').blur();
  const fullName = page.getByRole('textbox', { name: 'Full Name' });
  if (await fullName.count()) await fullName.fill('Decline Buyer');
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
  await pay.click();

  await page.waitForURL(new RegExp(`/checkout/${upsell.slug}`), { timeout: 120000 });
  await expect(page.getByTestId('order-summary-total').or(page.getByText(/199[.,]00/)).first()).toContainText(/199[.,]00/);
  await expect(decline(page)).toHaveCount(1);
  await decline(page).click();

  await page.waitForURL(new RegExp(`/checkout/${cheaper.slug}`));
  await expect(page.getByText(/49[.,]00/).first()).toBeVisible({ timeout: 30000 });
  await expect(decline(page)).toHaveCount(1);
  await decline(page).click();

  await page.waitForURL(/payment-status.*offer_declined=1/);
  await expect(page.getByText(source.name).first()).toBeVisible();
});

test('the link stays while the offer waits: bank transfer, free with the code, default and oto templates', async ({ page }) => {
  test.setTimeout(180000);
  const source = await product('s2', 49);
  const transfer = await product('transfer', 199, { checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] } });
  await offerOf(source.id, transfer.id);
  await page.goto(await mintOffer(source, transfer));
  await page.locator('input[name=payment-method][value=transfer]').check();
  await expect(decline(page)).toBeVisible();

  const freeSource = await product('s3', 49);
  const free = await product('free', 199, { checkout_template: 'oto' });
  await offerOf(freeSource.id, free.id, { discount_type: 'percentage', discount_value: 100 });
  await page.goto(await mintOffer(freeSource, free));
  await expect(page.locator('input[name=payment-method]')).toHaveCount(0);
  await expect(page.getByTestId('oto-countdown-banner')).toBeVisible({ timeout: 30000 });
  await expect(decline(page)).toHaveCount(1);

  const tipSource = await product('s4', 49);
  const tip = await product('tip', 199, { checkout_template: 'tip-jar', allow_custom_price: true, custom_price_min: 5 });
  await offerOf(tipSource.id, tip.id);
  await page.goto(await mintOffer(tipSource, tip));
  await expect(decline(page)).toHaveCount(1);

  await page.goto(`/pl/checkout/${free.slug}`);
  await expect(page.getByRole('heading', { name: free.name })).toBeVisible();
  await expect(decline(page)).toHaveCount(0);
});
