/**
 * Admin row actions: the product "More actions" menu opens next to its button, and the panel of payments
 * awaiting a decision names the product, says which payment each decision button closes and keeps the
 * keyboard focus in the list after a decision. Light and dark theme, axe on the panel.
 * @see src/components/ProductsTable.tsx
 * @see src/components/admin/PaymentsReconciliationPanel.tsx
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createTestAdmin, setAuthSession, supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { checkAccessibility } from './helpers/axe';

test.describe.configure({ mode: 'serial' });

const run = randomUUID().slice(0, 8);
let admin: Awaited<ReturnType<typeof createTestAdmin>>;
const productIds: string[] = [];
const recordIds: string[] = [];

async function signIn(page: Page, theme: 'light' | 'dark') {
  await acceptAllCookies(page);
  await setAuthSession(page, admin.email, admin.password);
  await page.addInitScript(t => localStorage.setItem('sf_theme', t), theme);
}

test.beforeAll(async () => {
  admin = await createTestAdmin('row-actions');
  // Long names make the menu wrap if it is measured before it gets its width.
  for (let i = 0; i < 8; i++) {
    const { data, error } = await supabaseAdmin.from('products').insert({ name: `Row actions ${run} ${i}`, slug: `row-actions-${run}-${i}`,
      price: 10, currency: 'PLN', is_active: true }).select('id').single();
    expect(error).toBeNull(); productIds.push(data!.id);
  }
});

test.afterAll(async () => {
  if (recordIds.length) await supabaseAdmin.from('admin_actions').delete().in('id', recordIds);
  await supabaseAdmin.from('audit_log').delete().eq('performed_by', admin.userId);
  if (productIds.length) await supabaseAdmin.from('products').delete().in('id', productIds);
  await admin.cleanup();
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`the More actions menu opens against its button at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page, 'light');
    await page.goto('/pl/dashboard/products');
    await page.getByRole('searchbox').or(page.getByPlaceholder(/Wyszukaj produkty/)).first().fill(`Row actions ${run}`);
    const rows = page.getByRole('row').filter({ hasText: `Row actions ${run}` });
    await expect(rows).toHaveCount(8);
    for (const index of [0, 2, 5]) {
      const trigger = rows.nth(index).getByRole('button', { name: 'Więcej akcji' });
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      const panel = trigger.locator('xpath=following-sibling::div');
      await expect(panel).toBeVisible();
      const [button, menu] = [await trigger.boundingBox(), await panel.boundingBox()];
      const below = Math.abs(menu!.y - (button!.y + button!.height + 4));
      const above = Math.abs(menu!.y + menu!.height - (button!.y - 4));
      expect(Math.min(below, above), `row ${index}: menu ${JSON.stringify(menu)} button ${JSON.stringify(button)}`).toBeLessThanOrEqual(1);
      expect(menu!.y).toBeGreaterThanOrEqual(0);
      expect(menu!.y + menu!.height).toBeLessThanOrEqual(viewport.height);
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
    }
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`awaiting payments name their product and keep focus in the list after a decision (${theme})`, async ({ page }) => {
    recordIds.push(...(await Promise.all([0, 1].map(async i => {
      const { data, error } = await supabaseAdmin.from('admin_actions').insert({ action: 'stripe_payment_needs_reconciliation',
        target_type: 'stripe_payment', target_id: `pi_rowactions_${theme}_${i}_${run}`,
        details: { reason: i === 0 ? 'price_changed' : 'product_deleted', order_number: i === 0 ? 900 + (theme === 'dark' ? 1 : 0) : null,
          product_id: i === 0 ? productIds[0] : randomUUID(), session_id: null, payment_intent_id: `pi_rowactions_${theme}_${i}_${run}`,
          amount: 1000, currency: 'PLN', customer_email: `held-${i}-${run}@example.com`, event_type: 'checkout.session.completed',
          severity: 'WARNING', context: 'payment_reconciliation' } }).select('id').single();
      expect(error).toBeNull(); return data!.id as string;
    }))));
    await signIn(page, theme);
    await page.goto('/pl/dashboard/payments');
    const panel = page.getByTestId('payments-reconciliation');
    const named = panel.getByRole('row').filter({ hasText: `held-0-${run}@example.com` });
    const deleted = panel.getByRole('row').filter({ hasText: `held-1-${run}@example.com` });
    // Columns: payment (row header), buyer, amount, product, reason, recorded, decision.
    await expect(named.getByRole('cell').nth(2)).toHaveText(`Row actions ${run} 0`);
    await expect(deleted.getByRole('cell').nth(2)).toHaveText('Produkt usunięty');
    await expect(panel).not.toContainText(productIds[0]);
    await checkAccessibility(page, { excludeSelectors: ['#cc-main'] });

    const orderNumber = 900 + (theme === 'dark' ? 1 : 0);
    const decide = named.getByRole('button', { name: `Oznacz jako rozstrzygnięte: zamówienie #${orderNumber}` });
    await expect(decide).toHaveText('Oznacz jako rozstrzygnięte');
    const following = panel.locator('tbody tr').nth(await panel.locator('tbody tr').evaluateAll((rows, id) =>
      rows.findIndex(row => row.textContent?.includes(id)), `held-0-${run}`) + 1).getByRole('rowheader');
    const nextPayment = (await following.count()) ? await following.textContent() : null;
    await decide.focus();
    await page.keyboard.press('Enter');
    await expect(named).toHaveCount(0);
    const focused = await page.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent }));
    expect(focused.tag).not.toBe('BODY');
    if (nextPayment) expect(focused).toEqual({ tag: 'TH', text: nextPayment });
    await deleted.getByRole('button', { name: `Oznacz jako rozstrzygnięte: płatność pi_rowactions_${theme}_1_${run}` }).click();
    await expect(deleted).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  });
}
