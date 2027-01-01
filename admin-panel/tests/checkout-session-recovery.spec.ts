/** Real local checkout recovery and localized email feedback. */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { test, startNativeCheckout, waitForNativeCheckoutReady, clickNativeCheckoutPay } from './helpers/checkout-intent';
import { supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { clearPaidCheckout, testStripe } from './helpers/stripe-test-events';
import { declineLinkSignup } from './helpers/stripe-link';
import { deleteCoupons } from './helpers/db-cleanup';

let product: { id: string; slug: string };
const sessions = new Set<string>();
test.beforeEach(async () => {
  const slug = `checkout-recovery-${randomUUID()}`;
  const { data, error } = await supabaseAdmin.from('products').insert({ slug, name: 'Checkout recovery', price: 19, currency: 'PLN', is_active: true, vat_exempt: true }).select('id,slug').single();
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
  if (product) {
    await supabaseAdmin.from('guest_purchases').delete().eq('product_id', product.id);
    await supabaseAdmin.from('payment_transactions').delete().eq('product_id', product.id);
    await supabaseAdmin.from('products').delete().eq('id', product.id);
  }
});
for (const locale of ['en', 'pl']) {
  test(`expired checkout offers a fresh session in ${locale} @J710`, async ({ page }) => {
    test.setTimeout(180000);
    const { data: event, error } = await supabaseAdmin.from('product_sessions').insert({ product_id: product.id, starts_at: '2099-06-01T12:00:00Z', timezone: 'Europe/Warsaw', capacity: 1 }).select('id').single();
    expect(error).toBeNull();
    expect((await supabaseAdmin.from('product_price_tiers').insert({ session_id: event!.id, price: 19, sort: 0 })).error).toBeNull();
    expect((await supabaseAdmin.from('products').update({ event_mode: true }).eq('id', product.id)).error).toBeNull();
    await acceptAllCookies(page);
    await page.goto(`/${locale}/checkout/${product.slug}?email=expiry-${randomUUID()}@example.com`);
    const opened = await (await startNativeCheckout(page)).json(); sessions.add(opened.checkoutSessionId);
    await page.locator('#fullName').fill('Recovery Buyer');
    for (const checkbox of await page.locator('input[type=checkbox][required]').all()) if (await checkbox.isVisible() && !await checkbox.isChecked()) await checkbox.check();
    const stripe = testStripe();
    await waitForNativeCheckoutReady(page);
    await stripe.checkout.sessions.expire(opened.checkoutSessionId);
    const numberLabel = locale === 'pl' ? 'Numer karty' : 'Card number';
    let card: ReturnType<typeof page.frames>[number] | undefined;
    await expect.poll(async () => {
      for (const frame of page.frames()) {
        const numberField = locale === 'pl' ? frame.getByRole('textbox', { name: numberLabel, exact: true }) : frame.locator('input[name=number]');
        if (await numberField.isVisible().catch(() => false)) { card = frame; return true; }
      }
      return false;
    }, { timeout: 60000 }).toBe(true);
    await (locale === 'pl' ? card!.getByRole('textbox', { name: numberLabel, exact: true }) : card!.locator('input[name=number]')).fill('4242424242424242');
    await (locale === 'pl' ? card!.getByRole('textbox', { name: 'Data ważności', exact: true }) : card!.locator('input[name=expiry]')).fill('1234');
    await (locale === 'pl' ? card!.getByRole('textbox', { name: 'Kod bezpieczeństwa', exact: true }) : card!.locator('input[name=cvc]')).fill('123');
    await expect(page.locator('button[type=submit]')).toBeEnabled();
    await page.locator('button[type=submit]').click();
    await expect(page.getByText(locale === 'pl' ? 'Sesja płatności wygasła.' : 'Your payment session has expired.')).toBeVisible();
    await expect(page.locator('button[type=submit]')).toHaveCount(0);
    const fresh = page.waitForResponse(response => response.url().endsWith('/api/create-payment-intent') && !response.request().postDataJSON().expireOnly);
    await page.getByRole('button', { name: locale === 'pl' ? 'Rozpocznij nowy koszyk' : 'Start a new checkout' }).click();
    const response = await fresh;
    expect(response.status()).toBe(200);
    const replacement = await response.json(); sessions.add(replacement.checkoutSessionId);
    expect(replacement.checkoutSessionId).not.toBe(opened.checkoutSessionId);
    await expect(page.locator('#fullName')).toHaveValue('Recovery Buyer');
    expect((await stripe.checkout.sessions.retrieve(opened.checkoutSessionId)).payment_status).toBe('unpaid');
    const { data: tx } = await supabaseAdmin.from('payment_transactions').select('id').eq('session_id', replacement.checkoutSessionId).single();
    const { data: reservation } = await supabaseAdmin.from('seat_reservations').select('status').eq('transaction_id', tx!.id).single();
    expect(reservation?.status).toBe('held');
  });

  test(`a checkout replaced while opening starts again with one click in ${locale} @J712`, async ({ page }) => {
    test.setTimeout(180000);
    await acceptAllCookies(page);
    await page.route('**/api/create-payment-intent', route => route.fulfill({ status: 409,
      json: { error: 'Checkout session has expired', code: 'checkout_session_expired' } }), { times: 1 });
    await page.goto(`/${locale}/checkout/${product.slug}?email=replaced-${randomUUID()}@example.com`);
    await expect(page.getByText(locale === 'pl' ? 'Sesja płatności wygasła.' : 'Your payment session has expired.')).toBeVisible({ timeout: 90000 });
    const reopened = page.waitForResponse('**/api/create-payment-intent');
    await page.getByRole('button', { name: locale === 'pl' ? 'Rozpocznij nowy koszyk' : 'Start a new checkout' }).click();
    const response = await reopened;
    expect(response.status()).toBe(200);
    sessions.add((await response.json()).checkoutSessionId);
    await waitForNativeCheckoutReady(page);
  });

  test(`overlong email is explained beside the field in ${locale} @J711`, async ({ page }) => {
    test.setTimeout(180000);
    await acceptAllCookies(page);
    await page.goto(`/${locale}/checkout/${product.slug}`);
    const opened = await (await startNativeCheckout(page)).json(); sessions.add(opened.checkoutSessionId);
    await page.locator('#checkoutEmail').fill('r'.repeat(255) + '@example.com');
    await page.locator('#fullName').fill('Email Buyer');
    for (const checkbox of await page.locator('input[type=checkbox][required]').all()) if (await checkbox.isVisible() && !await checkbox.isChecked()) await checkbox.check();
    const checked = page.waitForResponse(response => response.url().endsWith('/api/update-payment-metadata'));
    await clickNativeCheckoutPay(page);
    expect((await checked).status()).toBe(400);
    const error = page.locator('#checkout-email-error');
    await expect(error).toHaveText(locale === 'pl' ? 'Adres e-mail może mieć maksymalnie 254 znaki.' : 'Email addresses can have at most 254 characters.');
    await expect(page.locator('#checkoutEmail')).toHaveAttribute('aria-describedby', 'checkout-email-error');
    await page.locator('#checkoutEmail').fill('corrected@example.com');
    await expect(error).toHaveCount(0);
    expect((await testStripe().checkout.sessions.retrieve(opened.checkoutSessionId)).payment_status).toBe('unpaid');
  });
}

for (const eventMode of [false, true]) {
  test(`checkout tolerates a client clock two hours ahead, event=${eventMode} @J710`, async ({ page }) => {
    test.setTimeout(180000);
    if (eventMode) {
      const { data: event, error } = await supabaseAdmin.from('product_sessions').insert({ product_id: product.id, starts_at: '2099-06-01T12:00:00Z', timezone: 'Europe/Warsaw', capacity: 1 }).select('id').single();
      expect(error).toBeNull();
      expect((await supabaseAdmin.from('product_price_tiers').insert({ session_id: event!.id, price: 19, sort: 0 })).error).toBeNull();
      expect((await supabaseAdmin.from('products').update({ event_mode: true }).eq('id', product.id)).error).toBeNull();
    }
    await page.clock.setFixedTime(new Date(Date.now() + 7200_000));
    await acceptAllCookies(page);
    await page.goto(`/en/checkout/${product.slug}?email=clock-${randomUUID()}@example.com`);
    const response = await startNativeCheckout(page);
    expect(response.status()).toBe(200);
    const opened = await response.json(); sessions.add(opened.checkoutSessionId);
    expect(opened.expiresInSeconds).toBeGreaterThan(120);
    expect(opened).not.toHaveProperty('expiresAt');
    await expect(page.locator('button[type=submit]')).toBeEnabled({ timeout: 60000 });
    await expect(page.getByText('Your payment session has expired.')).toHaveCount(0);
  });
}

for (const choice of ['free amount', 'invalid amount', 'full coupon', 'free date', 'event notice', 'invalid quantity', 'sale limit', 'rapid return']) {
  test(`back to card after ${choice}`, async ({ page }) => {
    test.setTimeout(150000);
    const email = `return-${randomUUID()}@example.com`;
    const code = `FREE-${randomUUID().slice(0, 8)}`.toUpperCase();
    const event = choice === 'free date' || choice === 'event notice';
    const custom = choice.includes('amount') || choice === 'rapid return';
    const paidDate = randomUUID(), otherDate = randomUUID();
    const db = supabaseAdmin;
    if (event) {
      for (const [id, month, price] of [[paidDate, '06', 20], [otherDate, '07', choice === 'free date' ? 0 : 25]] as const) {
        await db.from('product_sessions').insert({ id, product_id: product.id, starts_at: `2099-${month}-01T12:00:00Z`, capacity: choice === 'event notice' ? 2 : 1 }).throwOnError();
        await db.from('product_price_tiers').insert({ session_id: id, price, sort: 0 }).throwOnError();
      }
    }
    await db.from('products').update({
      price: 20, event_mode: event,
      ...(custom && { allow_custom_price: true, custom_price_min: 0, custom_price_presets: [0, 20, 30] }),
      ...(choice === 'sale limit' && { sale_price: 10, sale_quantity_limit: 2 }),
      ...((choice === 'invalid quantity' || choice === 'sale limit') && { checkout_profile: { v: 1, modules: [
        { id: 'buyer', types: ['person'] }, { id: 'quantity', min: 1, max: 5, mode: 'checkout' },
      ] } }),
    }).eq('id', product.id).throwOnError();
    const coupon = choice === 'full coupon' ? (await db.from('coupons').insert({
      code, name: code, discount_type: 'percentage', discount_value: 100, is_active: true, allowed_product_ids: [product.id],
    }).select('id').single().throwOnError()).data : null;
    const stripe = testStripe();
    const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
    const number = card.locator('input[name=number]');
    const free = page.locator('.bg-sf-success-soft input[type=email]');
    const amount = page.locator('input[inputmode=decimal]');
    const quantity = page.locator('#checkoutQuantity');
    let resume: (() => void) | undefined;
    const session = async (response: Awaited<ReturnType<typeof startNativeCheckout>> | null) => {
      expect(response?.status()).toBe(200);
      const id: string = (await response!.json()).checkoutSessionId;
      expect(id).toMatch(/^cs_test_/);
      sessions.add(id);
      await expect(page.locator('[data-checkout-session-id]')).toHaveAttribute('data-checkout-session-id', id);
      await expect(number).toBeVisible({ timeout: 45000 });
      return id;
    };
    try {
      await acceptAllCookies(page);
      const query = new URLSearchParams();
      if (custom) query.set('amount', '20');
      if (choice !== 'free amount') query.set('email', email);
      if (event) query.set('session', paidDate);
      if (coupon) query.set('coupon', `OTHER-${code}`);
      await page.goto(`/en/checkout/${product.slug}?${query}`);
      let id = await session(await startNativeCheckout(page));
      for (let round = 0; round < (coupon ? 2 : 1); round++) {
        if (choice === 'rapid return') {
          const paused = new Promise<void>(resolve => { resume = resolve; });
          await page.route('**/api/create-payment-intent', async route => { await paused; await route.continue(); }, { times: 1 });
        }
        const closing = page.waitForRequest(r => r.url().endsWith('/api/create-payment-intent') && r.postDataJSON().expireOnly);
        if (coupon) {
          await page.getByLabel('Discount code', { exact: true }).fill(code);
          await page.getByRole('button', { name: 'Apply', exact: true }).click();
          await expect(free).toBeVisible();
        } else if (event) {
          if (choice === 'event notice') {
            await page.route('**/api/create-payment-intent', route => route.fulfill({ status: 409, json: { error: 'sold_out' } }), { times: 1 });
          }
          await page.locator(`input[value="${otherDate}"]`).check();
          if (choice === 'event notice') await expect(page.getByRole('button', { name: 'Choose a session' })).toBeVisible();
          else await expect(free).toBeVisible();
        } else if (choice === 'invalid amount') await amount.fill('');
        else if (custom) {
          await page.getByRole('button', { name: 'Free', exact: true }).click();
          // The free form waits for the card session to close; a rapid return leaves before that.
          if (choice === 'rapid return') await expect(free).toHaveCount(0);
          else await free.fill(email);
        } else {
          await quantity.fill(choice === 'sale limit' ? '4' : '6');
          await expect(choice === 'sale limit' ? page.getByTestId('sale-units-notice') : page.locator('#checkoutQuantity-error')).toBeVisible();
        }
        const closed = await closing;
        if (choice !== 'rapid return') expect((await closed.response())?.ok()).toBe(true);
        const opening = page.waitForRequest(r => r.url().endsWith('/api/create-payment-intent') && !r.postDataJSON().expireOnly, { timeout: 15000 });
        if (coupon) await page.getByRole('button', { name: 'Remove discount code' }).click();
        else if (event) await page.locator(`input[value="${paidDate}"]`).check();
        else if (custom) await amount.fill('20');
        else await quantity.fill('1');
        resume?.();
        const request = await opening;
        if (choice === 'free amount') expect(request.postDataJSON().email).toBe(email);
        const next = await session(await request.response());
        expect(next).not.toBe(id);
        if (custom && choice !== 'invalid amount') expect((await stripe.checkout.sessions.retrieve(next)).customer_email).toBe(email);
        expect((await stripe.checkout.sessions.retrieve(id)).status).toBe('expired');
        id = next;
      }
      if (choice !== 'free amount' && choice !== 'free date') return;
      await page.locator('#fullName').fill('Return Buyer');
      for (const box of await page.locator('input[type=checkbox][required]').all()) if (await box.isVisible() && !await box.isChecked()) await box.check();
      await number.fill('4242424242424242');
      await card.locator('input[name=expiry]').fill('1234');
      await card.locator('input[name=cvc]').fill('123');
      await declineLinkSignup(card);
      await clickNativeCheckoutPay(page);
      await page.waitForURL(/payment-status.*session_id=/);
      expect(await stripe.checkout.sessions.retrieve(id)).toMatchObject({ payment_status: 'paid', amount_total: 2000, currency: 'pln' });
      await expect.poll(async () => (await db.from('payment_transactions').select('status').eq('session_id', id).single()).data?.status,
        { timeout: 30000 }).toBe('completed');
      if (event) {
        const { data } = await db.from('seat_reservations').select('session_id,quantity,status,transaction:payment_transactions!inner(session_id)')
          .in('session_id', [paidDate, otherDate]).neq('status', 'released').throwOnError();
        expect(data).toEqual([{ session_id: paidDate, quantity: 1, status: 'confirmed', transaction: { session_id: id } }]);
      }
    } finally {
      resume?.();
      if (coupon) await deleteCoupons([coupon.id]);
    }
  });
}
