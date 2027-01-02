/** A guest and the same buyer signed in by mail in a second browser. */
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { supabaseAdmin as db } from '../helpers/admin-auth';
import { test, clickNativeCheckoutPay, startNativeCheckout, waitForNativeCheckoutReady } from '../helpers/checkout-intent';
import { acceptAllCookies } from '../helpers/consent';
import { deleteAuthUserByEmail } from '../helpers/db-cleanup';
import { extractMagicLink, openMagicLink, waitForEmail } from '../helpers/mailpit';
import { declineLinkSignup } from '../helpers/stripe-link';
import { testStripe } from '../helpers/stripe-test-events';

async function pay(page: Page, card: string) {
  await waitForNativeCheckoutReady(page);
  await page.locator('#fullName').fill('Anna Buyer');
  for (const box of await page.locator('input[type=checkbox][required]').all()) {
    if (await box.isVisible() && !await box.isChecked()) await box.check();
  }
  const frame = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await frame.locator('input[name=number]').fill(card);
  await frame.locator('input[name=expiry]').fill('1234');
  await frame.locator('input[name=cvc]').fill('123');
  await declineLinkSignup(frame);
  await clickNativeCheckoutPay(page);
}

for (const scenario of ['approve', 'restart', 'early']) {
  const restart = scenario === 'restart', early = scenario === 'early';
  test(early ? 'account clicks Pay after a guest starts bank approval'
    : `guest signs in during bank approval and ${restart ? 'starts over' : 'approves the guest payment'}`, async ({ page, baseURL }) => {
    const stripe = testStripe();
    const slug = `guest-sign-in-${randomUUID()}`, email = `${slug}@example.com`;
    const path = `/pl/checkout/${slug}`;
    const browser = await chromium.launch({ headless: true });
    const { data: product } = await db.from('products').insert({ slug, name: 'Guest checkout', price: 20,
      currency: 'PLN', is_active: true, vat_exempt: true, price_includes_vat: true }).select('id').single().throwOnError();
    const orders = async () => (await db.from('payment_transactions').select('session_id,status')
      .eq('product_id', product!.id).throwOnError()).data!;
    try {
      await acceptAllCookies(page);
      await page.goto(path);
      const guest = await (await startNativeCheckout(page)).json();
      const other = await browser.newPage({ baseURL });
      await acceptAllCookies(other);
      const signIn = async () => {
        const sent = await other.request.post('/api/auth/magic-link', { data: { email, flow: 'login', locale: 'pl', captchaToken: 'local-fixture' } });
        expect(sent.status()).toBe(200);
        const mail = await waitForEmail(email, { timeout: 30000 });
        const link = extractMagicLink(mail.HTML || mail.Text || '');
        expect(link).toBeTruthy();
        await openMagicLink(other, link!);
      };
      if (early) {
        await signIn();
        const opened = other.waitForResponse('**/api/create-payment-intent');
        await other.goto(path);
        expect((await opened).status()).toBe(200);
        await waitForNativeCheckoutReady(other);
      }
      await page.locator('#checkoutEmail').fill(email);
      await pay(page, '4000002760003184');
      const approval = () => page.frames().find(frame => frame.url().startsWith('https://testmode-acs.stripe.com/'));
      await expect.poll(() => approval()?.getByRole('button', { name: /Complete/ }).isVisible(), { timeout: 60000 }).toBe(true);
      const original = await stripe.checkout.sessions.retrieve(guest.checkoutSessionId, { expand: ['payment_intent'] });
      const intent = original.payment_intent;
      if (!intent || typeof intent === 'string') throw new Error('Missing payment');
      expect(intent.status).toBe('requires_action');

      if (!early) await signIn();
      const check = other.waitForResponse(early ? '**/api/update-payment-metadata' : '**/api/create-payment-intent');
      if (early) await pay(other, '4242424242424242');
      else await other.goto(path);
      const response = await check;
      expect(response.status()).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'CHECKOUT_PAYMENT_ACTION',
        cardSession: { clientSecret: original.id, bindingToken: guest.bindingToken } });
      await expect(other.getByRole('heading', { name: 'Sprawdzamy płatność' })).toBeVisible();
      await expect(other.getByRole('button', { name: 'Zacznij od nowa' })).toBeVisible();
      let paid = original.id;
      if (restart) {
        const opened = other.waitForResponse(r => r.url().endsWith('/api/create-payment-intent') && !r.request().postDataJSON().expireOnly);
        await other.getByRole('button', { name: 'Zacznij od nowa' }).click();
        paid = (await (await opened).json()).checkoutSessionId;
        expect((await stripe.checkout.sessions.retrieve(original.id)).status).toBe('expired');
        await pay(other, '4242424242424242');
        await expect.poll(async () => (await stripe.checkout.sessions.retrieve(paid)).payment_status, { timeout: 60000 }).toBe('paid');
      }
      const bank = approval()!;
      const complete = bank.getByRole('button', { name: /Complete/ });
      await complete.click();
      await expect(complete).toBeHidden({ timeout: 30000 });
      await expect.poll(async () => (await stripe.paymentIntents.retrieve(intent.id)).status, { timeout: 60000 })
        .toBe(restart ? 'canceled' : 'succeeded');
      await expect.poll(async () => (await orders()).filter(row => row.status === 'completed').map(row => row.session_id),
        { timeout: 60000 }).toEqual([paid]);
      const { data: userId } = await db.rpc('find_user_id_by_email', { p_email: email }).throwOnError();
      expect((await db.from('user_product_access').select('user_id').eq('product_id', product!.id).throwOnError()).data)
        .toEqual([{ user_id: userId }]);
      const sessions = await Promise.all((await orders()).map(row => stripe.checkout.sessions.retrieve(row.session_id!)));
      expect(sessions).toHaveLength(restart || early ? 2 : 1);
      const successful = sessions.filter(session => session.payment_status === 'paid');
      expect(successful.map(session => session.id)).toEqual([paid]);
      expect(successful[0]).toMatchObject({ amount_total: 2000, currency: 'pln', livemode: false });
      await (restart ? other : page).waitForURL(url => url.pathname.endsWith('/payment-status')
        && url.searchParams.get('session_id') === paid, { timeout: 60000 });
      console.log('Paid once', successful[0].payment_intent, 'guest', intent.id);
    } finally {
      await browser.close();
      for (const row of await orders()) {
        if ((await stripe.checkout.sessions.retrieve(row.session_id!)).status === 'open') await stripe.checkout.sessions.expire(row.session_id!);
      }
      for (const table of ['user_product_access', 'guest_purchases', 'payment_transactions']) {
        await db.from(table).delete().eq('product_id', product!.id).throwOnError();
      }
      await db.from('products').delete().eq('id', product!.id).throwOnError();
      await deleteAuthUserByEmail(db, email);
    }
  });
}
