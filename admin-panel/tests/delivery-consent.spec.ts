/** Anna buys a product with an add-on; the box covers both, and nothing is paid without it. */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { acceptAllCookies } from './helpers/consent';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = randomUUID();
const text = { delivery_consent_required: true, delivery_consent_text_pl: 'Chcę dostać produkt od razu.', delivery_consent_text_en: 'I want the product right away.' };
const ids: string[] = [];

test.beforeAll(async () => {
  for (const [name, slug, price] of [['TakeOS', `consent-main-${run}`, 199], ['Template pack', `consent-bump-${run}`, 49]] as const) {
    const { data, error } = await db.from('products').insert({ name, slug, price, currency: 'PLN', is_active: true, ...text }).select('id').single();
    if (error) throw error;
    ids.push(data.id);
  }
  const { error } = await db.from('order_bumps').insert({ main_product_id: ids[0], bump_product_id: ids[1], bump_title: 'Template pack', is_active: true });
  if (error) throw error;
});
test.afterAll(async () => {
  await db.from('order_bumps').delete().eq('main_product_id', ids[0]);
  await db.from('products').delete().in('id', ids);
});

for (const [locale, shown, applies] of [['pl', text.delivery_consent_text_pl, 'Dotyczy: TakeOS'], ['en', text.delivery_consent_text_en, 'Applies to: TakeOS']] as const) {
  for (const [width, height] of [[390, 844], [1280, 900]]) {
    test(`one empty box for both products, emptied by a cart change (${locale}, ${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await acceptAllCookies(page);
      await page.goto(`/${locale}/checkout/consent-main-${run}`);
      const field = page.getByTestId('delivery-consent');
      await expect(field).toHaveCount(1);
      await expect(field).toContainText(shown);
      await expect(field).toContainText(applies);
      const box = field.getByRole('checkbox');
      await expect(box).not.toBeChecked();
      await box.check();
      await page.getByRole('button', { name: /Template pack/ }).click();
      await expect(field).toContainText('Template pack');
      await expect(box).not.toBeChecked();
      await page.screenshot({ path: `test-results/delivery-consent-${locale}-${width}.png`, fullPage: true });
    });
  }
}
