/** Run separately on a PL + EU registered sandbox with the server preload tax-vies.cjs. */
import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { readBuyerPayload } from '@/lib/webhooks/buyer-payload-storage';
import { deleteAuthUserByEmail } from '../helpers/db-cleanup';
import { createTestAdmin, createTestUser, setAuthSession, supabaseAdmin as db } from '../helpers/admin-auth';
import { test, clickNativeCheckoutPay, waitForNativeCheckoutReady } from '../helpers/checkout-intent';
import { acceptAllCookies } from '../helpers/consent';
import { waitForHydration } from '../helpers/hydration';
import { declineLinkSignup } from '../helpers/stripe-link';
import { clearPaidCheckout, recordedEvent, sendStripeEvent, testStripe } from '../helpers/stripe-test-events';

const buyers = [
  { id: 'pl', nip: '1234563218', netCharge: 24600, vies: undefined },
  { id: 'de-valid', nip: 'DE123456789', netCharge: 20000, vies: 'valid' },
  { id: 'de-invalid', nip: 'DE111111111', netCharge: 23800, vies: 'invalid' },
  { id: 'de-person', nip: '', netCharge: 23800, vies: undefined },
  { id: 'ie', nip: 'IE1+23456W', netCharge: 24600, vies: 'valid' },
] as const;

/** Pay the open session from a separate page that names the US to the shop and to Stripe. */
async function paySeparately(page: Page, body: Record<string, unknown>, email: string) {
  await page.route('**/separate-checkout', route => route.fulfill({ contentType: 'text/html',
    body: '<script src="https://js.stripe.com/dahlia/stripe.js"></script><div id="card"></div>' }));
  await page.goto('/separate-checkout');
  await page.waitForFunction(() => 'Stripe' in window);
  await page.evaluate(async ([key, secret]) => {
    const scope = window as unknown as { Stripe: (key: string) => any; sdk: any };
    scope.sdk = scope.Stripe(key!).initCheckoutElementsSdk({ clientSecret: secret });
    scope.sdk.createPaymentElement({ fields: { billingDetails: { name: 'never', email: 'never', address: 'never' } } }).mount('#card');
  }, [process.env.STRIPE_PUBLISHABLE_KEY, body.clientSecret as string]);
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name=number]').fill('4242424242424242');
  await card.locator('input[name=expiry]').fill('1234');
  await card.locator('input[name=cvc]').fill('123');
  await declineLinkSignup(card);
  const result = await page.evaluate(async ([request, address]) => {
    const saved = await fetch('/api/update-payment-metadata', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: request });
    const { actions } = await (window as unknown as { sdk: any }).sdk.loadActions();
    if (address) await actions.updateEmail(address);
    await actions.updateBillingAddress({ name: 'Jan Kowalski', address: { country: 'US', postal_code: '94105', state: 'CA', city: 'San Francisco', line1: '1 Market St' } });
    const paid = await actions.confirm({ redirect: 'if_required' });
    return { saved: saved.status, paid: paid.type, error: paid.error?.message };
  }, [JSON.stringify(body), email]);
  expect(result).toEqual({ saved: 200, paid: 'success', error: undefined });
}

if (process.env.STRIPE_TAX_TEST_ACCOUNT) {
  test.beforeAll(async () => {
    expect((await testStripe().accounts.retrieve(null)).id).toBe(process.env.STRIPE_TAX_TEST_ACCOUNT);
    expect((await db.from('stripe_configurations').select('mode').eq('mode', 'test').throwOnError()).data).toEqual([]);
    expect((await db.from('shop_config').select('tax_mode').single().throwOnError()).data.tax_mode).toBe('stripe_tax');
  });
  test.use({ locale: 'pl', viewport: { width: 1280, height: 1800 } });
  const matrix = [false, true].flatMap(included => ['guest', 'known'].flatMap(entry => buyers.slice(0, 4).map(buyer => ({ included, entry, buyer }))));
  for (const entry of ['account', 'mapped', 'subscription', 'revised']) matrix.push({ included: false, entry, buyer: buyers[entry === 'revised' ? 1 : 3] });
  for (const entry of ['subscription-vat', 'subscription-mismatch', 'clover-vat', 'clover-mismatch']) {
    matrix.push({ included: false, entry, buyer: buyers[1] });
  }
  for (const entry of ['profile-separate-country', 'profile-person-separate-country', 'profile-earlier', 'profile-person-earlier']) {
    matrix.push({ included: false, entry, buyer: buyers[3] });
  }
  for (const entry of ['subscription-pl', 'subscription-country', 'clover-country', 'clover-pl', 'profile-country', 'profile-pl', 'profile-de']) {
    matrix.push({ included: false, entry, buyer: buyers[3] });
  }
  matrix.push({ included: false, entry: 'mismatch', buyer: buyers[1] },
    { included: false, entry: 'country', buyer: buyers[3] },
    { included: false, entry: 'retry', buyer: buyers[4] }, { included: false, entry: 'preview', buyer: buyers[4] });
  for (const { included, entry, buyer } of matrix) {
    const subscription = entry.startsWith('subscription');
    const known = entry === 'known' || subscription;
    const expected = entry.endsWith('mismatch') ? 'tax_id' : entry.endsWith('country') ? 'country' : undefined;
    const profile = entry.startsWith('profile');
    const separate = entry.includes('separate');
    const person = entry.startsWith('profile-person');
    // A checkout loaded before the update sends no country.
    const earlier = entry.endsWith('earlier');
    const webhookFirst = entry.startsWith('clover') || profile || subscription;
    const eventType = subscription ? 'invoice.paid' : 'purchase.completed';
    const country = entry.endsWith('-pl') ? 'PL' : webhookFirst && expected === 'country' ? 'US' : 'DE';
    const name = [buyer.nip ? buyer.id : country.toLowerCase() + '-person', included ? 'gross' : 'net', entry].join('-');
    test(name, async ({ page, request }) => {
      const slug = 'tax-' + randomUUID();
      const account = separate ? (person ? 'DE' : null) : country;
      const user = account && (country === 'US' && !separate || earlier || (separate && person) || ['account', 'mapped', 'profile-de'].includes(entry))
        ? await createTestUser('tax') : null;
      const member = subscription ? user ?? await createTestUser('subscription-tax') : null;
      const email = user?.email ?? member?.email ?? (slug + '@example.com');
      const stripe = testStripe();
      let mapped: string | undefined;
      const product = (await db.from('products').insert({ slug, name: 'Szablony umów', price: 200, currency: 'PLN',
        ...(profile && { checkout_profile: { v: 1, modules: [person ? { id: 'buyer', types: ['person'] }
          : { id: 'quantity', min: 1, max: 5, mode: 'checkout' }] } }),
        ...(subscription && { product_type: 'subscription', recurring_price: 200, billing_interval: 'month', billing_interval_count: 1 }),
        is_active: true, price_includes_vat: included, vat_rate: 23, vat_exempt: false }).select('id').single().throwOnError()).data;
      let id: string | null = null;
      const endpoint = randomUUID();
      try {
        // Inspect the persisted event. The local test resolver handles .invalid.
        await db.from('webhook_endpoints').insert({ id: endpoint, url: 'https://tax.invalid/' + slug,
          secret: randomUUID(), events: [eventType], is_active: true, product_filter_mode: 'selected' }).throwOnError();
        await db.from('webhook_endpoint_products').insert({ webhook_endpoint_id: endpoint, product_id: product.id }).throwOnError();
        if (webhookFirst) await page.route(url => url.pathname === '/payment/success', route => route.fulfill({ contentType: 'text/html', body: 'Paid' }));
        if (user) {
          if (profile || country === 'US') await db.from('profiles').upsert({
            id: user.userId, country: account!, ...(account === 'US' && { zip_code: '94105', address_line1: '1 Market St', city: 'San Francisco' }),
          }).throwOnError();
          if (entry === 'mapped') {
            const customer = await stripe.customers.create({ email, metadata: { sellf_user_id: user.userId } });
            mapped = customer.id;
            expect(customer.address).toBeNull();
            await db.from('stripe_customers').insert({ user_id: user.userId, stripe_customer_id: mapped }).throwOnError();
          }
          await setAuthSession(page, email, user.password);
        }
        // A preview without a number, followed by a positive VIES answer on Pay.
        if (entry === 'revised') await page.route('**/api/update-payment-metadata?taxPreview=1', route => route.fulfill({ json: { taxId: null } }));
        if (entry === 'retry') await page.route('**/api/update-payment-metadata?taxPreview=1', route => route.abort());
        if (earlier) await page.route('**/api/update-payment-metadata', async route => {
          const sent = route.request().postDataJSON();
          delete sent.country;
          delete sent.moduleValues?.buyer?.country;
          await route.continue({ postData: JSON.stringify(sent) });
        });
        let binding = '';
        page.on('response', async response => {
          if (response.url().endsWith('/api/create-payment-intent') && response.ok()) binding = (await response.json()).bindingToken ?? binding;
        });
        if (expected && !subscription && !separate) await page.route('**/api/update-payment-metadata', async route => {
          const response = await route.fetch();
          const saved = await db.from('payment_transactions').select('order_details').eq('session_id', id!).single().throwOnError();
          const details = saved.data.order_details as { buyer: Record<string, string | boolean> };
          // Pair a real Stripe payment with a different buyer country or VAT decision in the fixture.
          const difference = expected === 'country' ? { country: 'PL' } : { tax_id_vies: 'invalid', stripe_tax_id_used: false };
          if (profile) expect(details).toMatchObject({ stripe_tax_country: country });
          await db.from('payment_transactions').update({ order_details: profile ? { ...details, stripe_tax_country: 'PL' } : {
            ...details, buyer: { ...details.buyer, ...difference },
          } }).eq('session_id', id!).throwOnError();
          await route.fulfill({ response });
        });
        await acceptAllCookies(page);
        await page.goto('/pl/p/' + slug + (known ? '?email=' + email : ''));
        const mail = page.locator('#checkoutEmail');
        await waitForHydration(user ? page.locator('[id="buyer.email"]') : mail);
        if (profile) await expect(page.locator('#personCountry')).toHaveCount(0);
        if (profile || country === 'US') {
          const priced = separate ? account ?? 'PL' : country;
          await expect(page.getByTestId('order-summary-total')).toContainText(
            priced === 'DE' ? '238,00' : priced === 'PL' ? '246,00' : '200,00', { timeout: 30000 });
        }
        await waitForNativeCheckoutReady(page);
        const container = page.locator('[data-checkout-session-id]');
        id = await container.getAttribute('data-checkout-session-id');
        const opened = await stripe.checkout.sessions.retrieve(id!);
        if (subscription) expect(opened.customer).toBeTruthy();
        else {
          expect(opened.customer).toBeNull();
          expect(opened.customer_email).toBe(known || user ? email : null);
        }
        if (!known && !user) await mail.fill(email);
        if (!profile) await page.locator('#fullName').fill('Jan Kowalski');
        if (person) {
          await page.locator('[id="buyer.first_name"]').fill('Jan');
          await page.locator('[id="buyer.last_name"]').fill('Kowalski');
        }
        if (buyer.nip) {
          await page.locator('#wantInvoice').check();
          await page.locator('#nip').fill(buyer.nip);
          await page.locator('#nip').blur();
          const pl = buyer.id === 'pl';
          await page.locator('#companyName').fill(pl ? 'Firma Przykładowa' : 'Beispiel GmbH');
          await page.locator('#address').fill(pl ? 'Polna 1' : 'Musterstrasse 1');
          await page.locator('#postalCode').fill(pl ? '00-001' : '10115');
          await page.locator('#city').fill(pl ? 'Warszawa' : 'Berlin');
          await page.locator('#city').blur();
        } else if (!profile && country !== 'US') {
          await page.locator('#personCountry').selectOption('PL');
          await expect(page.getByTestId('order-summary-total')).toContainText(included ? '200,00' : '246,00');
          await page.locator('#personCountry').selectOption(country);
        }
        let shownTax = 0;
        let shown = 20000;
        const since = Math.floor(Date.now() / 1000) - 5;
        if (separate) {
          await expect.poll(() => binding).toBeTruthy();
          // Leaving the shop page would end the session, so this is a second tab.
          await paySeparately(await page.context().newPage(), { clientSecret: (await stripe.checkout.sessions.retrieve(id!)).client_secret, bindingToken: binding,
            productId: product.id, email, locale: 'pl', termsAccepted: true, country: 'US',
            moduleValues: person ? { buyer: { type: 'person', first_name: 'Jan', last_name: 'Kowalski', email, country: 'US' } } : { quantity: 1 } }, user ? '' : email);
        } else {
          const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
          await card.locator('input[name=number]').fill('4242424242424242');
          await card.locator('input[name=expiry]').fill('1234');
          await card.locator('input[name=cvc]').fill('123');
          await declineLinkSignup(card);
          const terms = container.locator('input[type=checkbox][required]');
          if (await terms.count()) await terms.first().check();
          await waitForNativeCheckoutReady(page);
          expect(await container.getAttribute('data-checkout-session-id')).toBe(id);
          const button = container.locator('button[type=submit]');
          if (entry === 'revised' || entry === 'retry') {
            await expect(button).toContainText(entry === 'retry' ? '200,00' : '238,00');
            await clickNativeCheckoutPay(page);
            await expect(page.locator('#checkout-payment-error')).toContainText('kwota', { timeout: 15000 });
            expect((await stripe.checkout.sessions.retrieve(id!)).payment_status).toBe('unpaid');
          }
          if (buyer.id === 'ie') await expect(button).toContainText('246,00');
          shownTax = Number((await page.getByText('VAT', { exact: true }).locator('..').innerText()).replace(/\D/g, ''));
          shown = Number((await button.innerText()).replace(/\D/g, ''));
          expect((await page.getByTestId('order-summary-total').innerText()).replace(/\D/g, '')).toBe(String(shown));
          if (process.env.STRIPE_TAX_SHOTS) await page.screenshot({ fullPage: true, path: process.env.STRIPE_TAX_SHOTS + '/' + name + '.png' });
          await clickNativeCheckoutPay(page);
          await page.waitForURL(url => webhookFirst ? url.pathname === '/payment/success' : url.pathname.endsWith('/payment-status'), { timeout: 90000 });
        }
        const session = await stripe.checkout.sessions.retrieve(id!, { expand: ['payment_intent'] });
        const payment = session.payment_intent;
        const charge = subscription ? (await stripe.invoices.retrieve(String(session.invoice))).amount_paid
          : payment && typeof payment !== 'string' ? payment.amount_received : null;
        console.log(name, 'button', shown, 'paid', charge, 'tax', session.total_details?.amount_tax, session.customer_details?.tax_exempt);
        expect(charge).toBe(shown);
        expect(session.amount_total).toBe(shown);
        expect(session.total_details?.amount_tax).toBe(shownTax);
        if (!included) expect(shown).toBe(country === 'US' ? 20000 : country === 'PL' ? 24600 : buyer.netCharge);
        if (buyer.id === 'ie') expect(session.customer_details?.tax_ids ?? []).toHaveLength(0);
        if (buyer.id === 'de-valid') expect(session.customer_details?.tax_exempt).toBe('reverse');
        const orderKey = subscription ? String(session.invoice) : id!;
        if (webhookFirst) {
          if (subscription) {
            expect(session.metadata?.stripe_tax_id_used).toBe(String(!!buyer.nip));
            // Pair the paid sandbox session with a different saved decision for the first invoice.
            if (expected) await stripe.checkout.sessions.update(session.id, { metadata: expected === 'country'
              ? { country: 'PL' } : { stripe_tax_id_used: 'false' } });
          } else {
            expect((await db.from('payment_transactions').select('status').eq('session_id', id!).single().throwOnError()).data.status).toBe('pending');
          }
          const event = await recordedEvent(subscription ? 'invoice.paid' : 'checkout.session.completed',
            e => 'id' in e.data.object && e.data.object.id === orderKey, since);
          if (event.type === 'checkout.session.completed') {
            console.log(name, event.api_version, event.data.object.ui_mode);
            expect(event.data.object.ui_mode).toBe('custom');
          }
          const delivery = await sendStripeEvent(request, event);
          expect(delivery.status(), await delivery.text()).toBe(200);
        }
        await expect.poll(async () => (await db.from('payment_transactions').select('amount,status,tax_total,order_details,fulfillment_pending')
          .eq('session_id', orderKey).eq('customer_email', email).single()).data, { timeout: 60000 }).toMatchObject({
          amount: shown, status: 'completed', tax_total: shownTax, fulfillment_pending: false,
          ...(profile && { order_details: person ? { buyer: { country: account ?? country } }
            : { buyer: { country }, stripe_tax_country: expected ? 'PL' : country } }),
          ...(!subscription && buyer.vies && { order_details: { buyer: { tax_id_vies: expected === 'tax_id' ? 'invalid' : buyer.vies,
            ...(buyer.id === 'ie' && { stripe_tax_id_used: false }) } } }),
        });
        const tx = await db.from('payment_transactions').select('metadata,order_number').eq('session_id', orderKey).single().throwOnError();
        expect((tx.data.metadata as Record<string, unknown>).tax_mismatch).toBe(expected);
        const log = await db.from('webhook_logs').select('payload').eq('endpoint_id', endpoint).eq('event_type', eventType).single().throwOnError();
        const event = await readBuyerPayload(log.data.payload) as { data: Record<string, Record<string, unknown>> };
        const paid = subscription ? event.data.invoice : event.data.order;
        expect(paid.taxMismatch).toBe(expected);
        console.log(name, eventType, 'taxMismatch', paid.taxMismatch ?? 'none');
        if (member) {
          expect(paid).toMatchObject({ amountPaid: shown / 100, currency: 'PLN', tax: shownTax / 100 });
          expect((await db.from('user_product_access').select('id').eq('product_id', product.id)
            .eq('user_id', member.userId).throwOnError()).data).toHaveLength(1);
        } else {
          expect(paid).toMatchObject({ amount: shown, grossTotal: shown, currency: 'PLN', netTotal: shown - shownTax, taxTotal: shownTax });
          if (user && (profile || expected)) expect((await db.from('user_product_access').select('id').eq('product_id', product.id)
            .eq('user_id', user.userId).throwOnError()).data).toHaveLength(1);
          if (expected && !user) expect((await db.from('guest_purchases').select('session_id').eq('session_id', id!)
            .eq('customer_email', email).throwOnError()).data).toHaveLength(1);
        }
        if (expected) {
          const admin = await createTestAdmin('tax-review');
          try {
            await setAuthSession(page, admin.email, admin.password);
            await page.goto('/pl/dashboard/payments?includeTest=1&order=' + tx.data.order_number);
            const warning = page.getByRole('dialog').getByRole('alert').filter({ hasText: 'Stripe' });
            await expect(warning).toContainText(expected === 'tax_id' ? 'numer VAT' : 'kraj nabywcy', { timeout: 30000 });
            if (process.env.STRIPE_TAX_SHOTS) await warning.screenshot({ path: process.env.STRIPE_TAX_SHOTS + '/' + name + '-alert.png' });
          } finally {
            await page.close();
            await admin.cleanup();
          }
        }
      } finally {
        await db.from('webhook_logs').delete().eq('endpoint_id', endpoint).throwOnError();
        await db.from('webhook_endpoints').delete().eq('id', endpoint).throwOnError();
        if (id) {
          const sessions = testStripe().checkout.sessions;
          const session = await sessions.retrieve(id);
          if (session.status === 'open') await sessions.expire(id);
          if (session.subscription) await stripe.subscriptions.cancel(String(session.subscription));
          if (subscription) {
            for (const line of (await sessions.listLineItems(id)).data) {
              if (line.price?.product) await stripe.products.update(String(line.price.product), { active: false });
            }
            if (session.customer) await stripe.customers.del(String(session.customer));
          } else await clearPaidCheckout(id);
        }
        if (mapped) await stripe.customers.del(mapped);
        for (const table of ['guest_purchases', 'user_product_access', 'payment_transactions', 'subscriptions']) await db.from(table).delete().eq('product_id', product.id).throwOnError();
        await deleteAuthUserByEmail(db, email);
        await db.from('products').delete().eq('id', product.id).throwOnError();
      }
    });
  }
}
