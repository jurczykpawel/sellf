/** The access email a payment page sends goes out in the language of the buyer's order, whoever opens the page. */
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { supabaseAdmin as db } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { extractMagicLink, waitForEmail } from './helpers/mailpit';
import { useSupabaseBuyerEmails } from './helpers/buyer-email-setting-playwright';
useSupabaseBuyerEmails();

test('a payment page opened in English by another visitor mails a Polish buyer in Polish @J791', async ({ page }) => {
  const id = randomUUID(), email = `status-language-${id}@example.com`, session = `cs_test_${id.replaceAll('-', '')}`;
  try {
    expect((await db.from('products').insert({ id, slug: `status-language-${id}`, name: 'Warsztat językowy', price: 67, currency: 'PLN' })).error).toBeNull();
    expect((await db.from('payment_transactions').insert({ session_id: session, product_id: id, customer_email: email, amount: 6700, currency: 'PLN',
      status: 'completed', metadata: { locale: 'pl' } })).error).toBeNull();
    await acceptAllCookies(page);
    await page.goto(`/en/p/status-language-${id}/payment-status?session_id=${session}`);
    await expect(page.getByRole('heading', { name: 'Magic Link Sent!' })).toBeVisible({ timeout: 30000 });
    const mail = await waitForEmail(email, { timeout: 20000 });
    expect(mail.Subject.replace(/ \([^()]*\)$/, "")).toBe('Dziękujemy za zakup: Warsztat językowy');
    expect(new URL(extractMagicLink(mail.HTML!)!).searchParams.get('redirect_to')).toContain('/pl/');
  } finally {
    await db.from('payment_transactions').delete().eq('product_id', id);
    await db.from('products').delete().eq('id', id);
    const { data: userId } = await db.rpc('find_user_id_by_email', { p_email: email });
    if (typeof userId === 'string' && userId) await db.auth.admin.deleteUser(userId);
  }
});
