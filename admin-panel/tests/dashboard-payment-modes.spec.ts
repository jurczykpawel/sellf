import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createTestAdmin, loginAsAdmin, supabaseAdmin as db } from './helpers/admin-auth';

test('test toggle preserves the product, separates opens and labels unknown guests', async ({ page }) => {
  const pid = randomUUID();
  const id = randomUUID();
  const admin = await createTestAdmin('dashboard-modes');
  try {
    await db.from('products').insert({ id: pid, name: 'Modes', slug: 'modes-' + pid, price: 10, currency: 'PLN' }).throwOnError();
    await db.from('payment_transactions').insert({
      id, product_id: pid, session_id: 'cs_test_' + id.replaceAll('-', ''), customer_email: 'pending@sellf.app',
      status: 'abandoned', amount: 1000, currency: 'PLN', metadata: { checkout_holds: true },
    }).throwOnError();
    await loginAsAdmin(page, admin.email, admin.password);
    await page.goto('/pl/dashboard?productId=' + pid);
    const opened = page.locator('dl div').filter({ has: page.getByText('Nie kliknęli „Zapłać”', { exact: true }) }).locator('dd');
    await expect(opened).toHaveText('0');
    await page.getByRole('button', { name: /Uwzględnij płatności testowe/ }).press('Enter');
    await page.getByRole('checkbox', { name: /Uwzględnij płatności testowe/ }).press('Space');
    await expect(page).toHaveURL(/includeTest=1/);
    expect(new URL(page.url()).searchParams.get('productId')).toBe(pid);
    await expect(opened).toHaveText('1');
    await page.reload();
    await expect(opened).toHaveText('1');
    await page.goto('/pl/dashboard/payments?order=' + id);
    const modal = page.getByRole('dialog');
    await expect(modal.getByText('Nieznany klient', { exact: true })).toBeVisible();
    await expect(modal.getByText('Testowa', { exact: true })).toBeVisible();
    await expect(page.getByText('pending@sellf.app', { exact: true })).toHaveCount(0);
  } finally {
    await db.from('payment_transactions').delete().eq('id', id).throwOnError();
    await db.from('products').delete().eq('id', pid).throwOnError();
    await admin.cleanup();
  }
});
