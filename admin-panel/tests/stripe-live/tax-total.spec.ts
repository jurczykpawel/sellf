/** Run separately on a PL + EU registered sandbox with the server preload tax-vies.cjs. */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { readBuyerPayload } from '@/lib/webhooks/buyer-payload-storage';
import { deleteAuthUserByEmail } from '../helpers/db-cleanup';
import { createTestUser, setAuthSession, supabaseAdmin as db } from '../helpers/admin-auth';
import { test, clickNativeCheckoutPay, waitForNativeCheckoutReady } from '../helpers/checkout-intent';
import { acceptAllCookies } from '../helpers/consent';
import { waitForHydration } from '../helpers/hydration';
import { declineLinkSignup } from '../helpers/stripe-link';
import { clearPaidCheckout, testStripe } from '../helpers/stripe-test-events';

const buyers = [
  { id: 'pl', nip: '1234563218', netCharge: 24600, vies: undefined },
  { id: 'de-valid', nip: 'DE123456789', netCharge: 20000, vies: 'valid' },
  { id: 'de-invalid', nip: 'DE111111111', netCharge: 23800, vies: 'invalid' },
  { id: 'de-person', nip: '', netCharge: 23800, vies: undefined },
] as const;

if (process.env.STRIPE_TAX_TEST_ACCOUNT) {
  test.beforeAll(async () => {
    expect((await testStripe().accounts.retrieve()).id).toBe(process.env.STRIPE_TAX_TEST_ACCOUNT);
    expect((await db.from('stripe_configurations').select('mode').eq('mode', 'test').throwOnError()).data).toEqual([]);
    expect((await db.from('shop_config').select('tax_mode').single().throwOnError()).data.tax_mode).toBe('stripe_tax');
  });
  test.use({ locale: 'pl', viewport: { width: 1280, height: 1800 } });
  const matrix = [false, true].flatMap(included => ['guest', 'known'].flatMap(entry => buyers.map(buyer => ({ included, entry, buyer }))));
  for (const entry of ['account', 'mapped', 'subscription', 'revised']) matrix.push({ included: false, entry, buyer: buyers[entry === 'revised' ? 1 : 3] });
  matrix.push({ included: false, entry: 'subscription-vat', buyer: buyers[1] });
  for (const { included, entry, buyer } of matrix) {
    const name = [buyer.id, included ? 'gross' : 'net', entry].join('-');
    const subscription = entry.startsWith('subscription');
    const known = entry === 'known' || subscription;
    test(name, async ({ page }) => {
      const slug = 'tax-' + randomUUID();
      const user = ['account', 'mapped'].includes(entry) ? await createTestUser('tax') : null;
      const email = user?.email ?? (slug + '@example.com');
      const stripe = testStripe();
      let mapped: string | undefined;
      const product = (await db.from('products').insert({ slug, name: 'Szablony umów', price: 200, currency: 'PLN',
        ...(subscription && { product_type: 'subscription', recurring_price: 200, billing_interval: 'month', billing_interval_count: 1 }),
        is_active: true, price_includes_vat: included, vat_rate: 23, vat_exempt: false }).select('id').single().throwOnError()).data;
      let id: string | null = null;
      const endpoint = randomUUID();
      try {
        if (!subscription) {
          // Inspect the persisted event. The local test resolver handles .invalid.
          await db.from('webhook_endpoints').insert({ id: endpoint, url: 'https://tax.invalid/' + slug,
            secret: randomUUID(), events: ['purchase.completed'], is_active: true, product_filter_mode: 'selected' }).throwOnError();
          await db.from('webhook_endpoint_products').insert({ webhook_endpoint_id: endpoint, product_id: product.id }).throwOnError();
        }
        if (user) {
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
        await acceptAllCookies(page);
        await page.goto('/pl/p/' + slug + (known ? '?email=' + email : ''));
        const mail = page.locator('#checkoutEmail');
        await waitForHydration(user ? page.locator('#fullName') : mail);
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
        await page.locator('#fullName').fill('Jan Kowalski');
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
        } else {
          await page.locator('#personCountry').selectOption('PL');
          await expect(page.getByTestId('order-summary-total')).toContainText(included ? '200,00' : '246,00');
          await page.locator('#personCountry').selectOption('DE');
        }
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
        if (entry === 'revised') {
          await expect(button).toContainText('238,00');
          await clickNativeCheckoutPay(page);
          await expect(page.locator('#checkout-payment-error')).toContainText('kwota', { timeout: 15000 });
          expect((await stripe.checkout.sessions.retrieve(id!)).payment_status).toBe('unpaid');
        }
        const shownTax = Number((await page.getByText('VAT', { exact: true }).locator('..').innerText()).replace(/\D/g, ''));
        const shown = Number((await button.innerText()).replace(/\D/g, ''));
        expect((await page.getByTestId('order-summary-total').innerText()).replace(/\D/g, '')).toBe(String(shown));
        if (process.env.STRIPE_TAX_SHOTS) await page.screenshot({ fullPage: true, path: process.env.STRIPE_TAX_SHOTS + '/' + name + '.png' });
        await clickNativeCheckoutPay(page);
        await page.waitForURL(/payment-status/, { timeout: 90000 });
        const session = await stripe.checkout.sessions.retrieve(id!, { expand: ['payment_intent'] });
        if (subscription) {
          const sub = await stripe.subscriptions.retrieve(String(session.subscription));
          const invoice = await stripe.invoices.retrieve(String(sub.latest_invoice));
          console.log(name, 'button', shown, 'paid', invoice.amount_paid);
          expect(invoice.amount_paid).toBe(shown);
          expect(shown).toBe(buyer.netCharge);
          return;
        }
        const pi = session.payment_intent;
        if (!pi || typeof pi === 'string') throw new Error('Missing payment');
        console.log(name, 'button', shown, 'paid', pi.amount_received, 'tax', session.total_details?.amount_tax, session.customer_details?.tax_exempt);
        expect(pi.amount_received).toBe(shown);
        expect(session.amount_total).toBe(pi.amount_received);
        expect(session.total_details?.amount_tax).toBe(shownTax);
        if (!included) expect(pi.amount_received).toBe(buyer.netCharge);
        if (buyer.vies === 'valid') expect(session.customer_details?.tax_exempt).toBe('reverse');
        await expect.poll(async () => (await db.from('payment_transactions').select('amount,status,tax_total,order_details')
          .eq('session_id', id!).eq('customer_email', email).single()).data, { timeout: 60000 }).toMatchObject({
          amount: pi.amount_received, status: 'completed', tax_total: session.total_details?.amount_tax,
          ...(buyer.vies && { order_details: { buyer: { tax_id_vies: buyer.vies } } }),
        });
        await expect.poll(async () => {
          const log = await db.from('webhook_logs').select('payload').eq('endpoint_id', endpoint)
            .eq('event_type', 'purchase.completed').maybeSingle().throwOnError();
          return log.data && readBuyerPayload(log.data.payload);
        }, { timeout: 30000 }).toMatchObject({ data: { order: {
          amount: shown, grossTotal: shown, currency: 'PLN', netTotal: shown - shownTax, taxTotal: shownTax,
        } } });
      } finally {
        if (!subscription) {
          await db.from('webhook_logs').delete().eq('endpoint_id', endpoint).throwOnError();
          await db.from('webhook_endpoints').delete().eq('id', endpoint).throwOnError();
        }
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
