import { useSupabaseBuyerEmails as registerSupabaseBuyerEmails } from '../helpers/buyer-email-setting-playwright';
registerSupabaseBuyerEmails();
/** Buyer reads the first delivered message after a real checkout. @see tests/journeys.yaml */
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { generateSellerKeypair, storeSellerKey } from '@/lib/license-keys/keys';
import { parseLicenseClaims } from '@/lib/license-keys/format';
import Stripe from 'stripe';
import { solveChallenge } from 'altcha-lib/v1';
import { checkAccessibility } from '../helpers/axe';
import type { Page } from '@playwright/test';
import { test, startNativeCheckout } from '../helpers/checkout-intent';
import { supabaseAdmin as db, createTestUser, setAuthSession } from '../helpers/admin-auth';
import { acceptAllCookies } from '../helpers/consent';
import { extractMagicLink, searchMessages, waitForEmail, openMagicLink } from '../helpers/mailpit';
import { arriveAtProduct } from '../helpers/guest-details';
import { deleteAuthUserByEmail } from '../helpers/db-cleanup';
import { declineLinkSignup } from '../helpers/stripe-link';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
type Kind = 'licensed-bundle' | 'guest' | 'signed-in' | 'trial' | 'coupon' | 'variant' | 'bundle' | 'event' | 'transfer';
async function captcha(page: Page): Promise<string> {
  const challenge = await (await page.request.get('/api/captcha/challenge')).json();
  const solution = await solveChallenge(challenge.challenge, challenge.salt, challenge.algorithm, challenge.maxnumber).promise;
  expect(solution).toBeTruthy();
  return Buffer.from(JSON.stringify({ ...challenge, number: solution!.number, took: solution!.took })).toString('base64');
}
async function insert(table: string, value: object) {
  const result = await db.from(table).insert(value).select().single();
  if (result.error) throw new Error(`${table}: ${result.error.message}`);
  return result.data!;
}
async function rows(table: string, column: string, value: string) {
  const result = await db.from(table).select('*').eq(column, value);
  if (result.error) throw new Error(`${table}: ${result.error.message}`);
  return result.data!;
}
async function remove(table: string, column: string, values: string[]) {
  if (!values.length) return;
  const result = await db.from(table).delete().in(column, values);
  if (result.error) throw new Error(`${table}: ${result.error.message}`);
}
async function run(page: Page, kind: Kind, locale: 'pl' | 'en' = 'en', trialCoupon = false, cancelBeforeClaim = false): Promise<void> {
  expect(process.env.STRIPE_LIVE_E2E).toBe('1');
  expect(process.env.STRIPE_SECRET_KEY).toMatch(/^sk_test_/);
  const slug = `first-mail-${kind}-${randomUUID().slice(0, 8)}`;
  const email = `${slug}@example.com`, password = 'FirstMailTest123!';
  const ids: string[] = [], sessions: string[] = [];
  const hydrationErrors: string[] = [];
  page.on('pageerror', error => { if (/hydrat|server rendered|didn.t match/i.test(error.message)) hydrationErrors.push(error.message); });
  let previewEnd: number | undefined;
  let trialEnd: number | undefined;
  const subscription = ['guest', 'signed-in', 'trial'].includes(kind);
  const reopenGuestReceipt = kind === 'guest' && !cancelBeforeClaim;
  let groupId: string | undefined, couponId: string | undefined;
  let buyerId: string | undefined;
  let receiptSessionId: string | undefined;
  let bankConfig: Record<string, unknown> | undefined;
  const customerIds = new Set<string>();
  // A failed cleanup step must not hide the failure that ended the test.
  const licensed = kind === 'licensed-bundle';
  let seller: Awaited<ReturnType<typeof createTestUser>> | undefined;
  let paymentIntent: string | undefined;
  let failure: unknown;
  try {
    if (kind === 'signed-in') {
      const result = await db.auth.admin.createUser({ email, password, email_confirm: true });
      expect(result.error).toBeNull(); buyerId = result.data.user!.id;
    }
    const product = await insert('products', {
      slug, name: `First mail ${kind}`, price: licensed ? 449 : kind === 'trial' ? 11 : 17, currency: 'PLN', is_active: true, vat_exempt: true,
      is_bundle: licensed || kind === 'bundle', event_mode: kind === 'event',
      ...(subscription ? { product_type: 'subscription', recurring_price: kind === 'trial' ? 11 : 17, billing_interval: 'month', billing_interval_count: 1, trial_days: kind === 'trial' ? 7 : null } : {}),
      ...(reopenGuestReceipt ? { is_listed: false, vat_exempt: false, price_includes_vat: true } : {}),
    });
    ids.push(product.id);
    if (licensed) {
      seller = await createTestUser('bundle-seller');
      await storeSellerKey(db, { sellerId: seller.userId, ...generateSellerKeypair(), custody: 'managed' });
      for (const [index, component] of [
        { slug: `${slug}-base`, name: 'Offline editor', is_active: false, license_tier: 'base', license_duration_days: null },
        { slug: `${slug}-pro`, name: 'Publisher Pro', is_active: true, license_tier: 'pro', license_duration_days: 365 },
      ].entries()) {
        const item = await insert('products', { ...component, seller_id: seller.userId, issue_license_on_purchase: true,
          price: 199, currency: 'PLN', is_listed: false, vat_exempt: true });
        ids.push(item.id);
        await insert('bundle_items', { bundle_product_id: product.id, component_product_id: item.id, display_order: index });
      }
    }
    if (kind === 'bundle' || kind === 'variant') {
      const other = await insert('products', { slug: `${slug}-other`, name: 'Other course', price: 29, currency: 'PLN', is_active: true, vat_exempt: true });
      ids.push(other.id);
      if (kind === 'bundle') await insert('bundle_items', { bundle_product_id: product.id, component_product_id: other.id, display_order: 0 });
      else {
        const group = await insert('variant_groups', { name: 'First mail plans', slug, is_active: true }); groupId = group.id;
        await insert('product_variant_groups', { group_id: group.id, product_id: product.id, variant_name: 'Selected plan', display_order: 0 });
        await insert('product_variant_groups', { group_id: group.id, product_id: other.id, variant_name: 'Other plan', display_order: 1 });
      }
    }
    if (kind === 'event') {
      const event = await insert('product_sessions', { product_id: product.id, starts_at: '2099-06-01T12:00:00Z', timezone: 'Europe/Warsaw', title: 'June workshop', capacity: 20, online_url: 'https://example.com/first-mail-room' });
      await insert('product_price_tiers', { session_id: event.id, price: 17, sort: 0 });
    }
    let couponCode: string | undefined;
    if (kind === 'coupon' || trialCoupon) {
      const coupon = await insert('coupons', { code: `FREE-${randomUUID().slice(0,8)}`.toUpperCase(), discount_type: 'percentage', discount_value: trialCoupon ? 50 : 100, is_active: true });
      couponId = coupon.id; couponCode = coupon.code;
    }
    await acceptAllCookies(page);
    if (buyerId) await setAuthSession(page, email, password);
    expect(await searchMessages(email), 'No earlier message or resend').toHaveLength(0);
    if (kind === 'variant') {
      await page.goto(`/en/v/${groupId}`);
      await expect(page.getByText('Selected plan', { exact: true }).first()).toBeVisible();
      await page.getByRole('main').getByRole('button', { name: 'Select', exact: true }).first().click();
      await expect(page).toHaveURL(new RegExp(`/checkout/${slug}(?:[?]|$)`));
      await startNativeCheckout(page);
    }
    if (kind !== 'transfer') await page.goto(`/${locale}/checkout/${slug}?email=${encodeURIComponent(email)}${couponCode ? `&coupon=${couponCode}` : ''}`);
    if (kind === 'transfer') {
      bankConfig = (await rows('bank_transfer_config', 'id', 'true'))[0];
      expect((await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: 'Local workshop', bank_account_number: 'PL61109010140000071219812874', bank_transfer_grant_access_on_placement: true }).eq('id', true)).error).toBeNull();
      expect((await db.from('products').update({ checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] } }).eq('id', product.id)).error).toBeNull();
      const response = await page.request.post('/api/orders/bank-transfer', { data: { productId: product.id, email, termsAccepted: true, captchaToken: await captcha(page), moduleValues: { buyer: { type: 'person', first_name: 'First', last_name: 'Buyer', email } } } });
      expect(response.status(), await response.text()).toBe(200);
      expect(await response.json()).toMatchObject({ amount: 1700, currency: 'PLN' });
      expect((await rows('payment_transactions', 'product_id', product.id))[0].status).toBe('awaiting_payment');
    } else if (kind === 'coupon') {
      await page.locator('input[type="email"]').fill(email);
      for (const checkbox of await page.locator('input[type="checkbox"]:not(#wantInvoice):not(#wantRecipient)').all()) if (await checkbox.isVisible()) await checkbox.check();
      await page.getByRole('button', { name: /Send magic link/i }).click();
    } else {
      const checkout = await startNativeCheckout(page);
      const created = await checkout.json();
      if (created.checkoutSessionId) sessions.push(created.checkoutSessionId);
      if (kind === 'trial') {
        await expect(page.getByTestId('order-summary-total')).toContainText(locale === 'pl' ? '0,00' : '0.00');
        await expect(page.getByTestId('trial-later-total')).toContainText(locale === 'pl' ? '11,00' : '11.00');
        await expect(page.getByRole('button', { name: locale === 'pl' ? 'Rozpocznij 7 dni za darmo' : 'Start 7 days free' })).toBeEnabled({ timeout: 30000 });
        await expect(page.getByTestId('trial-first-payment').first()).toBeVisible();
        if (trialCoupon) await expect(page.getByText(locale === 'pl' ? 'Kod rabatowy nie ma zastosowania' : 'Discount codes do not apply', { exact: false })).toBeVisible();
        await checkAccessibility(page, { excludeSelectors: ['iframe', 'altcha-widget', '#sf-cc-root'] });
        await page.screenshot({ path: test.info().outputPath('trial-before-confirmation.png'), fullPage: true });
      }
      if (await page.locator('#checkoutEmail').isVisible()) await page.locator('#checkoutEmail').fill(email);
      if (await page.locator('#fullName').isVisible()) await page.locator('#fullName').fill('First Mail Buyer');
      for (const checkbox of await page.locator('input[type="checkbox"]:not(#wantInvoice):not(#wantRecipient)').all()) if (await checkbox.isVisible()) await checkbox.check();
      const frame = page.frameLocator('iframe[src*="elements-inner-payment"]');
      await expect(frame.locator('input[name="number"]')).toBeVisible({ timeout: 60000 });
      await frame.locator('input[name="number"]').fill('4242424242424242');
      await frame.locator('input[name="expiry"]').fill('1234');
      await frame.locator('input[name="cvc"]').fill('123');
      await declineLinkSignup(frame);
      if (kind === 'trial') {
        const time = page.getByTestId('trial-first-payment').first();
        previewEnd = Date.parse((await time.getAttribute('datetime'))!) / 1000;
        const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
        expect(await time.innerText()).toBe(new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: zone }).format(new Date(previewEnd * 1000)));
      }
      // Simulate leaving the return page before it can send the first email.
      const magicLinkRoute = '**/api/auth/magic-link';
      if (reopenGuestReceipt) await page.route(magicLinkRoute, route => route.abort());
      await page.locator('button[type="submit"]').click();
      await page.waitForURL(/payment-status.*session_id=/, { timeout: 120000 });
      const receiptUrl = page.url();
      const sessionId = new URL(receiptUrl).searchParams.get('session_id')!;
      receiptSessionId = sessionId;
      if (!sessions.includes(sessionId)) sessions.push(sessionId);
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.customer) customerIds.add(typeof session.customer === 'string' ? session.customer : session.customer.id);
      expect(session.status).toBe('complete');
      expect(session.metadata?.locale).toBe(locale);
      if (licensed) paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent!.id;
      expect(session.amount_total).toBe(licensed ? 44900 : kind === 'trial' ? 0 : 1700);
      expect(session.payment_status).toBe('paid');
      if (reopenGuestReceipt) {
        expect(session.total_details?.amount_tax).toBe(318);
        await page.goto('about:blank');
        await expect.poll(async () => (await rows('payment_transactions', 'product_id', product.id))
          .filter(tx => tx.stripe_invoice_id && tx.status === 'completed' && !tx.fulfillment_pending), { timeout: 60000 }).toHaveLength(1);
        expect(await searchMessages(email)).toHaveLength(0);
        await page.unroute(magicLinkRoute);
        await page.goto(receiptUrl);
      }
      if (kind === 'trial') {
        const subId = typeof session.subscription === 'string' ? session.subscription : session.subscription!.id;
        const sub = await stripe.subscriptions.retrieve(subId);
        expect(sub.status).toBe('trialing');
        expect(sub.trial_end! - sub.trial_start!).toBe(7 * 86400);
        expect(sub.items.data[0].price.unit_amount).toBe(1100);
        expect(Math.abs(sub.trial_end! - previewEnd!)).toBeLessThan(90);
        trialEnd = sub.trial_end!;
      }
      // Record provider facts without customer identifiers, metadata, or secrets.
      appendFileSync(`${process.env.STRIPE_LIVE_ARTIFACTS}/first-mail-provider.jsonl`, JSON.stringify({ kind, object: session.object, mode: session.mode, status: session.status, payment_status: session.payment_status, amount_total: session.amount_total, currency: session.currency, reopenedAfterBooking: reopenGuestReceipt }) + '\n');
      await expect.poll(async () => (await rows('payment_transactions', 'product_id', product.id)).filter(tx => tx.status === 'completed').length, { timeout: 60000 }).toBe(1);
      if (kind === 'signed-in') {
        await expect.poll(async () => (await rows('user_product_access', 'product_id', product.id)).some(access => access.user_id === buyerId), { timeout: 60000 }).toBe(true);
        expect(await searchMessages(email), 'Signed-in checkout opens access directly').toHaveLength(0);
        // Request the first link through the public flow, rather than resending one.
        const response = await page.request.post('/api/auth/magic-link', { data: { flow: 'post_checkout', email, productSlug: slug, locale: 'en', captchaToken: await captcha(page) } });
        expect(response.status(), await response.text()).toBe(200);
      } else if (subscription) {
        expect(await rows('user_product_access', 'product_id', product.id), 'Confirmation is required before subscription access').toHaveLength(0);
        expect(await rows('guest_purchases', 'product_id', product.id)).toHaveLength(0);
      }
    }
    const mail = await waitForEmail(email, { timeout: 60000 });
    expect(await searchMessages(email), 'Exactly the first delivered message').toHaveLength(1);
    if (licensed) {
      const keys = await rows('issued_licenses', 'email', email);
      expect(keys).toHaveLength(2);
      expect(keys.map(k => k.order_id)).toEqual([paymentIntent, paymentIntent]);
      for (const [index, name] of ['Offline editor', 'Publisher Pro'].entries()) {
        const key = keys.find(k => k.product_id === ids[index + 1]);
        expect(key.revoked_at).toBeNull();
        const claims = parseLicenseClaims(key.license_key)!;
        expect(claims).toMatchObject(index === 0 ? { product: `${slug}-base`, tier: 'base', exp: null }
          : { product: `${slug}-pro`, tier: 'pro', exp: claims.iat + 365 * 86400 });
        const label = `${name} (${claims.product})`;
        const body = mail.HTML?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        expect(body?.includes(`${label} ${key.license_key}`)).toBe(true);
      }
      if (!paymentIntent) throw new Error('Missing Stripe payment intent');
      const refund = await stripe.refunds.create({ payment_intent: paymentIntent });
      expect(refund).toMatchObject({ amount: 44900, currency: 'pln', status: 'succeeded' });
      await expect.poll(async () => (await rows('issued_licenses', 'email', email))
        .filter(k => k.revoked_at && k.revocation_reason === 'refund').map(k => k.id).sort(),
        { timeout: 60000 }).toEqual(keys.map(k => k.id).sort());
      expect(await searchMessages(email)).toHaveLength(1);
      return;
    }
    if (kind === 'signed-in') {
      // A link asked for with a typed address says nothing about what that address bought.
      expect(mail.HTML).not.toContain(`First mail ${kind}`);
      expect(mail.HTML).not.toContain('17.00');
    } else if (kind !== 'coupon') {
      expect(mail.HTML).toContain(`First mail ${kind}`);
      expect(mail.HTML).toContain(kind === 'trial' ? locale === 'pl' ? '0,00\u00a0zł' : 'PLN\u00a00.00' : locale === 'pl' ? '17,00\u00a0zł' : 'PLN\u00a017.00');
    } else {
      // No purchase exists until the coupon is redeemed after confirmation.
      expect(await rows('payment_transactions', 'product_id', product.id)).toHaveLength(0);
    }
    if (kind === 'trial') {
      expect(mail.HTML).toContain(locale === 'pl' ? '7 dni próby' : '7-day trial');
      expect(mail.HTML).toContain(new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(trialEnd! * 1000)));
    }
    if (kind === 'variant') expect(mail.HTML).not.toContain('Other course');
    if (kind === 'event') {
      expect(mail.HTML).toContain('2099');
      expect(mail.HTML).toContain('https://example.com/first-mail-room');
    }
    if (kind === 'transfer') {
      expect(mail.HTML).toContain('PL61 1090 1014 0000 0712 1981 2874'); // grouped in fours
      expect(mail.HTML).toContain('Bank transfer instructions');
    }
    let paidEnd: number | undefined;
    if (cancelBeforeClaim) {
      const [row] = await rows('subscriptions', 'product_id', product.id);
      const invoices = await stripe.invoices.list({ subscription: row.stripe_subscription_id, status: 'paid', limit: 1 });
      paidEnd = invoices.data[0].lines.data[0].period.end;
      await stripe.subscriptions.cancel(row.stripe_subscription_id);
      await expect.poll(async () => (await rows('subscriptions', 'product_id', product.id))[0]?.status, { timeout: 60000 }).toBe('canceled');
      await expect.poll(async () => Date.parse((await rows('subscriptions', 'product_id', product.id))[0]?.paid_access_expires_at ?? ''), { timeout: 60000 }).toBe(paidEnd * 1000);
    }
    const link = extractMagicLink(mail.HTML || mail.Text || ''); expect(link).toBeTruthy();
    await openMagicLink(page, link!);
    await arriveAtProduct(page, slug);
    const userId = (await db.rpc('find_user_id_by_email', { p_email: email })).data as string;
    expect(userId).toBeTruthy(); buyerId = userId;
    await expect.poll(async () => (await rows('user_product_access', 'product_id', product.id)).some(access => access.user_id === userId), { timeout: 60000 }).toBe(true);
    if (paidEnd) expect(Date.parse((await rows('user_product_access', 'product_id', product.id))[0].access_expires_at)).toBe(paidEnd * 1000);
    if (kind === 'variant') expect(await rows('user_product_access', 'product_id', ids[1])).toHaveLength(0);
    if (kind === 'bundle') expect((await rows('user_product_access', 'product_id', ids[1])).some(access => access.user_id === userId)).toBe(true);
    if (couponId) expect(await rows('coupon_redemptions', 'coupon_id', couponId)).toHaveLength(trialCoupon ? 0 : 1);
    await page.goto(`/${locale}/my-products`);
    await expect(page.getByText(`First mail ${kind}`, { exact: true }).first()).toBeVisible();
    expect(hydrationErrors).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('first-mail-access.png'), fullPage: true });
    if (cancelBeforeClaim) {
      const sessionId = receiptSessionId!;
      const before = await page.request.post('/api/verify-payment', { data: { session_id: sessionId } });
      expect(await before.json()).toMatchObject({ payment_status: 'paid', access_granted: true });
      const [payment] = await rows('payment_transactions', 'product_id', product.id);
      await stripe.refunds.create({ payment_intent: payment.stripe_payment_intent_id });
      await expect.poll(async () => (await rows('payment_transactions', 'product_id', product.id))[0]?.status, { timeout: 60000 }).toBe('refunded');
      const after = await page.request.post('/api/verify-payment', { data: { session_id: sessionId } });
      expect(after.status()).toBe(200);
      expect(await after.json()).toMatchObject({ payment_status: 'refunded', access_granted: false, send_magic_link: false });
      await page.goto(`/en/p/${slug}/payment-status?session_id=${sessionId}`);
      await expect(page.getByText('Payment refunded', { exact: true })).toBeVisible();
      await expect(page.getByText('Access granted', { exact: true })).toHaveCount(0);
      expect(await rows('user_product_access', 'product_id', product.id)).toHaveLength(0);
      await page.screenshot({ path: test.info().outputPath('subscription-refund-receipt.png') });
    }

  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      for (const id of ids) for (const sub of await rows('subscriptions', 'product_id', id)) {
        // Stripe answers "No such subscription" when asked to cancel one it has already ended.
        if (sub.status !== 'canceled' && (await stripe.subscriptions.retrieve(sub.stripe_subscription_id)).status !== 'canceled') {
          await stripe.subscriptions.cancel(sub.stripe_subscription_id);
        }
        await expect.poll(async () => (await rows('subscriptions', 'product_id', id)).every(row => row.status === 'canceled'), { timeout: 60000 }).toBe(true);
      }
      for (const productId of ids) for (const tx of await rows('payment_transactions', 'product_id', productId)) {
        if (tx.session_id?.startsWith('cs_') && !sessions.includes(tx.session_id)) sessions.push(tx.session_id);
      }
      for (const id of sessions) {
        const session = await stripe.checkout.sessions.retrieve(id);
        if (session.status === 'open') await stripe.checkout.sessions.expire(id);
      }
      for (const id of ids) {
        const product = (await rows('products', 'id', id))[0];
        const price = product?.stripe_price_id ? await stripe.prices.retrieve(product.stripe_price_id) : null;
        const productId = product?.stripe_product_id || (typeof price?.product === 'string' ? price.product : price?.product.id);
        if (productId) await stripe.products.update(productId, { default_price: '', active: false });
        if (price) await stripe.prices.update(price.id, { active: false });
      }
      await remove('guest_purchases', 'product_id', ids);
      await remove('user_product_access', 'product_id', ids);
      if (couponId) {
        await remove('coupon_redemptions', 'coupon_id', [couponId]);
        await remove('coupon_reservations', 'coupon_id', [couponId]);
      }
      await remove('payment_transactions', 'product_id', ids);
      await remove('subscriptions', 'product_id', ids);
      if (groupId) await remove('variant_groups', 'id', [groupId]);
      await remove('bundle_items', 'bundle_product_id', ids);
      if (seller) await remove('issued_licenses', 'email', [email]);
      await remove('products', 'id', ids);
      if (couponId) await remove('coupons', 'id', [couponId]);
      if (seller) {
        await remove('seller_license_keys', 'seller_id', [seller.userId]);
        await seller.cleanup();
      }
      if (bankConfig) expect((await db.from('bank_transfer_config').update(bankConfig).eq('id', true)).error).toBeNull();
      await remove('auth_mail_retries', 'email', [email]);
      await deleteAuthUserByEmail(db, email);
      for (const id of customerIds) await stripe.customers.del(id);
    } catch (cleanupError) {
      if (failure === undefined) throw cleanupError;
      console.error('[first-purchase-mail] cleanup failed after the test failed:', cleanupError instanceof Error ? cleanupError.message : cleanupError);
    }
  }
}
test('new guest subscription first mail confirms access after the invoice is booked @J140', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await run(page, 'guest', 'pl');
});
test('signed-in subscription first requested mail is a plain sign-in link @J141', async ({ page }) => run(page, 'signed-in'));
test('trial subscription first mail confirms trial access @J142', async ({ page }) => run(page, 'trial'));
test('full coupon first invitation redeems access @J143', async ({ page }) => run(page, 'coupon'));
test('variant first mail identifies only selected plan @J144', async ({ page }) => run(page, 'variant'));
test('Polish variant first mail identifies only selected plan @J144', async ({ page }) => run(page, 'variant', 'pl'));
test('bundle first mail opens included course @J145', async ({ page }) => run(page, 'bundle'));
test('event first mail includes session and opens access @J146', async ({ page }) => run(page, 'event'));
test('transfer first mail includes due amount and opens early access @J147', async ({ page }) => run(page, 'transfer'));

// These views share a buyer timezone that differs from the app server.
test.describe('localized trial offer', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });
  test('Polish buyer sees zero today, billing terms and first trial mail @J148', async ({ page }) => run(page, 'trial', 'pl', true));
  test('English buyer sees zero today, billing terms and first trial mail @J148', async ({ page }) => run(page, 'trial', 'en', true));
});

test('guest canceled subscription first mail retains paid access @J730', async ({ page }) => run(page, 'guest', 'en', false, true));

test('paid bundle delivers two licenses and refunds both', async ({ page }) => run(page, 'licensed-bundle', 'pl'));
