import { test, expect } from '@playwright/test';
import { acceptAllCookies } from './helpers/consent';
import { supabaseAdmin } from './helpers/admin-auth';
import { openMagicLink } from './helpers/mailpit';
import { waitForHydration } from './helpers/hydration';

/**
 * Details of a guest order reach the profile only after the buyer confirms them after signing in.
 * GUEST_DETAILS_SHOTS=<dir> also saves phone screenshots of the screen and of the profile card (PL, EN).
 */
const SHOTS = process.env.GUEST_DETAILS_SHOTS;

test.describe('Guest order details', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('buyer confirms them on the way to the product and finds them in the profile', async ({ page, baseURL }) => {
    test.setTimeout(120000);
    const run = crypto.randomUUID().slice(0, 8);
    const email = `guest-details-e2e-${run}@example.com`;
    const session = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
    const slug = `guest-details-e2e-${run}`;
    const product = await supabaseAdmin.from('products').insert({ name: `Photo course ${run}`, slug, price: 10, currency: 'PLN', is_active: true }).select('id').single();
    expect(product.error).toBeNull();
    const productId = product.data!.id;
    let userId = '';
    try {
      expect((await supabaseAdmin.from('payment_transactions').insert({ product_id: productId, customer_email: email, amount: 1000, currency: 'PLN', status: 'completed', session_id: session,
        metadata: { full_name: 'Anna Kowalska', needs_invoice: 'true', company_name: 'Studio Anna Kowalska', nip: '5260250274', address: 'ul. Wiejska 1', city: 'Warszawa', postal_code: '00-902', country: 'PL' } })).error).toBeNull();
      expect((await supabaseAdmin.from('guest_purchases').insert({ product_id: productId, customer_email: email, session_id: session, transaction_amount: 1000 })).error).toBeNull();
      const user = await supabaseAdmin.auth.admin.createUser({ email, email_confirm: true });
      expect(user.error).toBeNull();
      userId = user.data.user!.id;
      const link = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email });
      expect(link.error).toBeNull();
      await acceptAllCookies(page);
      const redirectTo = encodeURIComponent(`/pl/auth/product-access?product=${slug}`);
      await openMagicLink(page, `${baseURL}/auth/callback?redirect_to=${redirectTo}&type=magiclink&token_hash=${link.data.properties!.hashed_token}`);

      await expect(page).toHaveURL(/\/pl\/auth\/guest-details\?next=/);
      await expect(page.getByRole('heading', { name: 'Potwierdź swoje dane' })).toBeVisible();
      await expect(page.getByText('ul. Wiejska 1, 00-902 Warszawa, Polska')).toBeVisible();
      const screen = page.url();
      if (SHOTS) {
        await page.screenshot({ path: `${SHOTS}/screen-pl.png` });
        await page.goto(screen.replace('/pl/auth/guest-details', '/en/auth/guest-details'));
        await expect(page.getByRole('heading', { name: 'Confirm your details' })).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/screen-en.png` });
        for (const locale of ['en', 'pl']) {
          await page.goto(`/${locale}/profile`);
          await expect(page.getByRole('button', { name: locale === 'pl' ? 'Potwierdzam dane' : 'Confirm details' })).toBeVisible();
          await page.screenshot({ path: `${SHOTS}/profile-${locale}.png` });
        }
        await page.goto(screen);
      }

      const confirm = page.getByRole('button', { name: 'Potwierdzam dane' });
      await waitForHydration(confirm);
      await confirm.click();
      await expect(page).toHaveURL(new RegExp(`/p/${slug}|product=${slug}`), { timeout: 60000 });
      await expect(page.getByRole('status').filter({ hasText: 'Dane zapisane w profilu.' })).toBeVisible();

      await page.goto('/pl/profile');
      await expect(page.locator('#profile-company-name')).toHaveValue('Studio Anna Kowalska');
      await expect(page.locator('#profile-tax-id')).toHaveValue('5260250274');
      await expect(page.getByRole('button', { name: 'Potwierdzam dane' })).toHaveCount(0);
    } finally {
      await supabaseAdmin.from('guest_purchases').delete().eq('session_id', session);
      await supabaseAdmin.from('payment_transactions').delete().eq('session_id', session);
      if (userId) await supabaseAdmin.auth.admin.deleteUser(userId);
      await supabaseAdmin.from('products').delete().eq('id', productId);
    }
  });
});
