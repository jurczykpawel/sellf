/** A guest buys a "pay what you want" subscription with a real test card, chosen amount to access. */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import Stripe from 'stripe';
import { test, waitForNativeCheckoutReady, clickNativeCheckoutPay } from '../helpers/checkout-intent';
import { supabaseAdmin as db } from '../helpers/admin-auth';
import { acceptAllCookies } from '../helpers/consent';
import { deleteAuthUserByEmail, deleteChecked } from '../helpers/db-cleanup';
import { declineLinkSignup } from '../helpers/stripe-link';
import { useSupabaseBuyerEmails as registerSupabaseBuyerEmails } from '../helpers/buyer-email-setting-playwright';

registerSupabaseBuyerEmails();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

test('a guest pays the chosen monthly amount and the subscription is recorded @J46', async ({ page }) => {
  test.setTimeout(300000);
  expect(process.env.STRIPE_SECRET_KEY).toMatch(/^sk_test_/);
  const run = randomUUID(), email = `pwyw-live-${run}@example.com`, productId = randomUUID();
  let subscriptionId: string | undefined;
  try {
    expect((await db.from('products').insert({ id: productId, name: 'Monthly support', slug: `pwyw-live-${run}`, price: 19, currency: 'PLN', is_active: true,
      product_type: 'subscription', recurring_price: 19, billing_interval: 'month', billing_interval_count: 1,
      allow_custom_price: true, custom_price_min: 19, custom_price_presets: [30], vat_exempt: true })).error).toBeNull();
    await acceptAllCookies(page);
    await page.goto(`/en/checkout/pwyw-live-${run}?amount=30`);
    await expect(page.locator('#checkoutEmail')).toBeVisible({ timeout: 90000 });
    await page.locator('#checkoutEmail').fill(email);
    await page.locator('#fullName').fill('Stripe Test Buyer');
    await waitForNativeCheckoutReady(page);
    const frame = page.frameLocator('iframe[title="Secure payment input frame"][src*="elements-inner-payment"]');
    await frame.locator('input[name="number"]').fill('4242424242424242');
    await frame.locator('input[name="expiry"]').fill('1234');
    await frame.locator('input[name="cvc"]').fill('123');
    await declineLinkSignup(frame);
    await clickNativeCheckoutPay(page);
    await page.waitForURL(/payment-status.*session_id=/, { timeout: 120000 });

    await expect.poll(async () => (await db.from('payment_transactions').select('amount, status, customer_email').eq('product_id', productId).eq('status', 'completed')).data,
      { timeout: 90000 }).toEqual([{ amount: 3000, status: 'completed', customer_email: email }]);
    const stored = await db.from('subscriptions').select('stripe_subscription_id, status').eq('product_id', productId).single();
    expect(stored.data?.status).toBe('active');
    subscriptionId = stored.data!.stripe_subscription_id;
    const item = (await stripe.subscriptions.retrieve(subscriptionId!)).items.data[0];
    expect(item.price.unit_amount).toBe(3000);
  } finally {
    if (subscriptionId) await stripe.subscriptions.cancel(subscriptionId);
    for (const table of ['user_product_access', 'payment_transactions', 'subscriptions']) await deleteChecked(table, db.from(table).delete().eq('product_id', productId));
    await deleteChecked('products', db.from('products').delete().eq('id', productId));
    await deleteAuthUserByEmail(db, email);
  }
});
