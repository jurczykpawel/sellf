/**
 * The panel shows a webhook signing secret in full only once, right after the endpoint is
 * created or its secret rotated; the list and the edit form show the short form (W384,
 * REG-2026-12-10-rc7-E3-B3). Both one-time views pass axe.
 *
 * @see src/components/WebhooksPageContent.tsx
 * @see src/components/webhooks/WebhookSecretOnce.tsx
 */
import { test, expect, type Page } from '@playwright/test';
import { acceptAllCookies } from './helpers/consent';
import { setAuthSession, createTestAdmin, supabaseAdmin as db } from './helpers/admin-auth';
import { checkAccessibility } from './helpers/axe';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

const LOCALES = { en, pl } as const;
const EVENT = { en: 'Purchase Completed', pl: 'Zakup zakończony' } as const;
const masked = (secret: string) => `whsec_…${secret.slice(-4)}`;

async function readOnceSecret(page: Page, label: string, note: string): Promise<string> {
  await expect(page.getByRole('status').filter({ hasText: note })).toBeVisible({ timeout: 10000 });
  const secret = await page.getByRole('textbox', { name: label, exact: true }).inputValue();
  expect(secret).toMatch(/^whsec_[0-9a-f]{32,}$/);
  return secret;
}

test.describe('Webhook signing secret in the panel', () => {
  let admin: { email: string; password: string; cleanup: () => Promise<void> };
  const urls: string[] = [];
  test.beforeAll(async () => { admin = await createTestAdmin('wh-secret-mask'); });
  test.afterAll(async () => {
    if (urls.length) await db.from('webhook_endpoints').delete().in('url', urls);
    await admin.cleanup();
  });

  for (const locale of ['en', 'pl'] as const) {
    test(`${locale}: full secret once after create and rotate, short form elsewhere`, async ({ page }) => {
      const w = LOCALES[locale].admin.webhooks;
      const url = `https://example.com/w384-${locale}-${Date.now()}`;
      urls.push(url);
      await acceptAllCookies(page);
      await page.goto('/');
      await setAuthSession(page, admin.email, admin.password);
      await page.goto(`/${locale}/dashboard/webhooks`);
      await expect(page.getByRole('heading', { name: w.title })).toBeVisible({ timeout: 15000 });

      await page.getByRole('button', { name: w.addEndpoint }).first().click();
      await page.locator('#webhook-url').fill(url);
      await page.locator('#webhook-form label', { hasText: EVENT[locale] }).locator('input[type="checkbox"]').check();
      await page.locator('button[type="submit"][form="webhook-form"]').click();

      const created = page.getByRole('dialog', { name: w.createdSecretTitle });
      await expect(created).toBeVisible({ timeout: 15000 });
      const secret = await readOnceSecret(page, w.secret, w.secretShownOnce.slice(0, 20));
      await checkAccessibility(page);
      await created.getByRole('button', { name: w.createdSecretDone }).click();
      await expect(created).toBeHidden();

      const row = page.getByRole('row').filter({ hasText: url });
      await expect(row.getByText(masked(secret))).toBeVisible({ timeout: 10000 });
      await expect(page.locator('body')).not.toContainText(secret);

      await row.getByRole('button', { name: w.editLabel.replace('{name}', url) }).click();
      const form = page.getByRole('dialog').filter({ has: page.locator('#webhook-form') });
      await expect(form.getByText(masked(secret))).toBeVisible({ timeout: 10000 });
      await expect(form.getByText(w.secretMaskedHint)).toBeVisible();
      await form.getByRole('button', { name: w.rotateSecret }).click();
      await form.getByRole('button', { name: w.confirmRotateSecret }).click();
      const rotated = await readOnceSecret(page, w.secret, w.secretShownOnce.slice(0, 20));
      expect(rotated).not.toBe(secret);
      await checkAccessibility(page);
      await page.keyboard.press('Escape');
      await expect(form).toBeHidden();

      await expect(row.getByText(masked(rotated))).toBeVisible({ timeout: 10000 });
      await expect(page.locator('body')).not.toContainText(rotated);
    });
  }
});
