import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { test, startNativeCheckout } from './helpers/checkout-intent';
import { setAuthSession, supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { declineLinkSignup } from './helpers/stripe-link';

for (const other of [false, true]) test(`signed-in buyer, ${other ? 'other' : 'no link'} address`, async ({ page }) => {
  test.setTimeout(200000);
  const run = randomUUID().slice(0, 8), email = `account-${run}@example.com`, password = `Pw-${run}-Aa1!`;
  const { data: u, error: ue } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true });
  if (ue) throw ue;
  const { data: p, error } = await supabaseAdmin.from('products').insert({ name: `Account ${run}`, slug: `account-${run}`, price: 19, currency: 'PLN', is_active: true, vat_exempt: true }).select('id,slug').single();
  if (error) { await supabaseAdmin.auth.admin.deleteUser(u.user.id); throw error; }
  try {
    await acceptAllCookies(page);
    await setAuthSession(page, email, password);
    await page.goto(`/en/checkout/${p.slug}${other ? "?email=inny@example.com" : ""}`);
    await startNativeCheckout(page);
    await expect(page.getByRole('button', { name: 'Change account' })).toBeVisible({ timeout: 90000 });
    await expect(page.getByText(email, { exact: true })).toBeVisible();
    await expect(page.locator('#checkoutEmail')).toHaveCount(0);
    await page.locator('#fullName').fill('Account Buyer');
    const frame = page.frameLocator('iframe[src*="elements-inner-payment"]');
    await frame.locator('input[name=number]').fill('4242424242424242');
    await frame.locator('input[name=expiry]').fill('12 / 34');
    await frame.locator('input[name=cvc]').fill('123');
    await declineLinkSignup(frame);
    const country = frame.locator('select[name=country]');
    if (await country.count()) await country.selectOption('PL');
    for (const consent of await page.getByRole('checkbox', { name: /^I agree to the/ }).all()) await consent.check();
    const pay = page.getByRole('button', { name: /^Pay / });
    await expect(pay).toBeEnabled({ timeout: 30000 });
    await pay.click();
    await page.waitForURL(/\/payment-status/, { timeout: 60000 });
    await expect.poll(async () => {
      const { data, error } = await supabaseAdmin.from('payment_transactions').select('customer_email')
        .eq('product_id', p.id).eq('status', 'completed').maybeSingle();
      if (error) throw error;
      return data?.customer_email;
    }, { timeout: 60000 }).toBe(email);
  } finally {
    await supabaseAdmin.from('payment_transactions').delete().eq('product_id', p.id);
    await supabaseAdmin.from('products').delete().eq('id', p.id);
    await supabaseAdmin.auth.admin.deleteUser(u.user.id);
  }
});
