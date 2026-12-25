import { useSupabaseBuyerEmails as registerSupabaseBuyerEmails } from '../helpers/buyer-email-setting-playwright';
registerSupabaseBuyerEmails();
/** A real test-mode payment in EUR for a product priced in PLN, with an add-on and a coupon. @see README.md */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { supabaseAdmin as db } from '../helpers/admin-auth';
import { acceptAllCookies } from '../helpers/consent';
import { clickNativeCheckoutPay, test, waitForNativeCheckoutReady } from '../helpers/checkout-intent';
import { deleteAuthUserByEmail } from '../helpers/db-cleanup';
import { buyFrom, createCourse, sellInEuro, shot } from '../helpers/foreign-sales';
import { extractMagicLink, openMagicLink, waitForEmail } from '../helpers/mailpit';
import { getStripeCheckoutSession } from '../helpers/stripe-checkout';
import { declineLinkSignup } from '../helpers/stripe-link';

test('a buyer from Germany pays 26.99 EUR and gets both products', async ({ page }) => {
  const restore = await sellInEuro();
  const course = await createCourse('en');
  const email = `buyer-eur-${randomUUID()}@example.com`;
  try {
    await acceptAllCookies(page);
    await buyFrom(page, 'DE');
    await page.goto(`/en/checkout/${course.slug}?coupon=${course.code}`);
    await page.locator('#checkoutEmail').fill(email);
    await page.locator('#fullName').fill('Anna Schmidt');
    await page.getByRole('button', { name: course.bumpName }).click();
    await waitForNativeCheckoutReady(page);
    await expect(page.getByTestId('order-summary-total')).toHaveText('€26.99');
    const session = (await page.locator('[data-checkout-session-id]').getAttribute('data-checkout-session-id'))!;
    const card = page.frameLocator('iframe[title="Secure payment input frame"][src*="elements-inner-payment"]');
    await card.locator('input[name="number"]').fill('4242424242424242');
    await card.locator('input[name="expiry"]').fill('1234');
    await card.locator('input[name="cvc"]').fill('123');
    await declineLinkSignup(card);
    const terms = page.locator('[data-checkout-session-id] input[type="checkbox"][required]');
    if (await terms.count()) await terms.first().check();
    await clickNativeCheckoutPay(page);
    await page.waitForURL(/payment-status/, { timeout: 90000 });
    await expect.poll(async () => (await db.from('payment_transactions').select('status,amount,currency,base_currency,base_amount')
      .eq('session_id', session).single()).data, { timeout: 90000 }).toMatchObject({ status: 'completed', amount: 2699, currency: 'EUR', base_currency: 'PLN' });
    await shot(page, 'en-1280-paid-eur');
    const mail = await waitForEmail(email, { timeout: 60000 });
    await openMagicLink(page, extractMagicLink(mail.HTML || mail.Text || '')!);
    await expect.poll(async () => (await db.from('user_product_access').select('product_id').in('product_id', [course.id, course.bump])).data
      ?.map(row => row.product_id).sort(), { timeout: 60000 }).toEqual([course.id, course.bump].sort());
    const stripe = await getStripeCheckoutSession(session);
    expect(stripe.session).toMatchObject({ amount_total: 2699, currency: 'eur', payment_status: 'paid' });
  } finally {
    await deleteAuthUserByEmail(db, email).catch(() => undefined);
    await course.remove();
    await restore();
  }
});
