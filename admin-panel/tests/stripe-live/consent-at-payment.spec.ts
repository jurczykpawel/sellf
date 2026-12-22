/** The buyer changes cookie preferences after Stripe has already rendered the card fields. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import Stripe from 'stripe';
import { consentFromCookie } from '@/lib/attribution/browser';
import { supabaseAdmin as db } from '../helpers/admin-auth';
import { clickNativeCheckoutPay, startNativeCheckout, test, waitForNativeCheckoutReady } from '../helpers/checkout-intent';
import { declineLinkSignup } from '../helpers/stripe-link';
import { unacknowledged } from '../helpers/webhook-ack-report';

test.describe.configure({ mode: 'default' });

const artifacts = process.env.STRIPE_LIVE_ARTIFACTS;
function rows(name: string) {
  return readFileSync(`${artifacts}/${name}.jsonl`, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

// Keep the test configuration in place through both deliveries, even when the first one already logged Purchase.
async function waitForPaymentWebhooks(sessionId: string) {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  const events = new Map<string, string>();
  await expect.poll(async () => {
    for await (const event of stripe.events.list({
      types: ['checkout.session.completed', 'payment_intent.succeeded'], created: { gte: session.created }, limit: 100,
    })) {
      if (event.type === 'checkout.session.completed' && event.data.object.id === sessionId) events.set(event.type, event.id);
      if (event.type === 'payment_intent.succeeded' && event.data.object.id === intent) events.set(event.type, event.id);
      if (events.size === 2) break;
    }
    return events.size;
  }, { timeout: 60000 }).toBe(2);
  const expected = Array.from(events, ([type, id]) => ({ type, id }));
  await expect.poll(() => unacknowledged(expected, rows('stripe')), { timeout: 60000 }).toEqual([]);
}

const config = {
  consent_provider: 'sellf', cookie_consent_enabled: true, conversion_tracking_mode: 'strict',
  gtm_ss_enabled: true, ga4_measurement_id: 'G-TEST123456', gtm_server_container_url: process.env.STRIPE_LIVE_RECEIVER_URL,
  fb_capi_enabled: false, facebook_pixel_id: null, gtm_container_id: null,
};
let previous: Record<string, unknown> | undefined;
test.beforeEach(async () => {
  expect(process.env.STRIPE_SECRET_KEY).toMatch(/^sk_test_/);
  expect(config.gtm_server_container_url).toBeTruthy();
  previous = (await db.from('integrations_config').select(Object.keys(config).join(',')).eq('id', 1).single<Record<string, unknown>>().throwOnError()).data;
  await db.from('integrations_config').update(config).eq('id', 1).throwOnError();
});
test.afterEach(async () => {
  if (previous) await db.from('integrations_config').update(previous).eq('id', 1).throwOnError();
  previous = undefined;
});

for (const initial of ['marketing', 'none'] as const) {
  const final = initial === 'marketing' ? 'none' : 'marketing';
  test(`strict Purchase follows the change from ${initial} to ${final} at Pay`, async ({ page }) => {
    const slug = 'consent-' + randomUUID();
    const email = slug + '@example.com';
    const { data: product } = await db.from('products').insert({
      slug, name: 'Checkout preferences', price: 17, currency: 'PLN', is_active: true, vat_exempt: true,
    }).select('id').single().throwOnError();
    const decision = () => page.evaluate(() => document.cookie).then(consentFromCookie);
    try {
      if (initial === 'marketing') {
        await page.goto('/en/store');
        await page.getByRole('button', { name: 'Accept all', exact: true }).click({ timeout: 30000 });
        await expect.poll(decision).toBe(initial);
      }
      await page.goto(`/en/checkout/${slug}?email=${encodeURIComponent(email)}`);
      const { checkoutSessionId: session } = await (await startNativeCheckout(page)).json();
      await waitForNativeCheckoutReady(page);
      const frame = page.frameLocator('iframe[src*="elements-inner-payment"]');
      await expect(frame.locator('input[name="number"]')).toBeVisible({ timeout: 60000 });
      const { data: pending } = await db.from('checkout_attribution').select('payload').eq('ref', session).single().throwOnError();
      expect(pending.payload.consent).toBe(initial);
      if (initial === 'marketing') {
        await page.getByRole('button', { name: 'Cookie preferences', exact: true }).click({ timeout: 15000 });
        await page.getByRole('button', { name: 'Reject all', exact: true }).click({ timeout: 15000 });
      } else {
        await page.getByRole('button', { name: 'Accept all', exact: true }).click({ timeout: 15000 });
      }
      await expect.poll(decision).toBe(final);
      await page.locator('#fullName').fill('Checkout Buyer');
      const terms = page.locator('[data-checkout-session-id] input[type=checkbox][required]');
      if (await terms.isVisible()) await terms.check();
      await frame.locator('input[name="number"]').fill('4242424242424242');
      await frame.locator('input[name="expiry"]').fill('1234');
      await frame.locator('input[name="cvc"]').fill('123');
      await declineLinkSignup(frame);
      await expect(page.locator('[data-checkout-session-id]')).toHaveAttribute('data-checkout-session-id', session);
      await clickNativeCheckoutPay(page);
      await page.waitForURL(/payment-status.*session_id=/, { timeout: 90000 });
      await waitForPaymentWebhooks(session);
      const logs = async () => (await db.from('tracking_logs').select('status,skip_reason,destination,http_status')
        .eq('source', 'server').eq('event_name', 'Purchase').eq('order_id', session).throwOnError()).data;
      await expect.poll(async () => (await logs()).length, { timeout: 90000 }).toBeGreaterThan(0);
      for (const log of await logs()) {
        expect(log).toMatchObject(final === 'marketing'
          ? { status: 'success', destination: 'gtm_ss', http_status: 204 }
          : { status: 'skipped', skip_reason: 'no_consent_strict_mode' });
      }
      const { data: order } = await db.from('payment_transactions').select('id,status').eq('session_id', session).single().throwOnError();
      expect(order.status).toBe('completed');
      const { data: source } = await db.from('purchase_attribution').select('consent').eq('transaction_id', order.id).single().throwOnError();
      expect(source.consent).toBe(final);
      const hits = rows('gtm').filter(hit => hit.session === session);
      if (final === 'none') expect(hits).toHaveLength(0);
      else {
        expect(hits.length).toBeGreaterThan(0);
        for (const hit of hits) expect(hit).toMatchObject({ event: 'purchase', gcs: 'G111', hasEmail: true });
      }
    } finally {
      for (const table of ['guest_purchases', 'payment_transactions']) {
        await db.from(table).delete().eq('product_id', product.id).throwOnError();
      }
      await db.from('products').delete().eq('id', product.id).throwOnError();
    }
  });
}
