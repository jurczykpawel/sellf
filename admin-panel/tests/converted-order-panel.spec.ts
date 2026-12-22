/** A converted order in the admin panel: both amounts, the rate, and a refund in the charged and product currency.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import { expect, test } from '@playwright/test';
import { createTestAdmin, loginAsAdmin, supabaseAdmin as db } from './helpers/admin-auth';
import { createCourse, sellInEuro, shot } from './helpers/foreign-sales';

const TEXT = {
  pl: { amounts: /22,99\s€ · 100,04\szł/, section: 'Przeliczenie', rate: /1\szł = 0,2298162\s€/, mid: /0,22531\s€.*2,00%/s,
    refunded: /7,00\s€ · 30,46\szł/, left: /15,99\s€ · 69,58\szł/, part: /Po kursie zamówienia: 43,51\szł/, refund: 'Zwrot' },
  en: { amounts: /€22\.99 · PLN\s100\.04/, section: 'Conversion', rate: /PLN\s1 = €0\.2298162/, mid: /€0\.22531.*2\.00%/s,
    refunded: /€7\.00 · PLN\s30\.46/, left: /€15\.99 · PLN\s69\.58/, part: /At the order rate: PLN\s43\.51/, refund: 'Refund' },
};

for (const locale of ['pl', 'en'] as const) for (const width of [390, 1280]) {
  test(`${locale} ${width}px: converted order with a partial refund`, async ({ page }) => {
    test.setTimeout(150000);
    const t = TEXT[locale];
    const restore = await sellInEuro();
    const course = await createCourse(locale);
    const admin = await createTestAdmin(`c5-panel-${locale}-${width}`);
    try {
      const session = 'cs_test_' + course.id.replaceAll('-', '');
      const email = `c5-${course.id}@example.com`;
      const { data: placed } = await db.rpc('place_order', {
        p_order: { product_id: course.id, session_id: session, currency: 'EUR', customer_email: email,
          fx: { base_currency: 'PLN', base_amount: 10004, fx_rate: 0.2298162, fx_rate_mid: 0.22531, fx_margin_bps: 200,
            fx_source: 'fixed', fx_rate_at: new Date().toISOString() } },
        p_lines: [{ product_id: course.id, item_type: 'main_product', quantity: 1, unit_price: 22.99, total_price: 22.99,
          discounted_total: 22.99, base_discounted_total: 100.04, currency: 'EUR', product_name: course.bumpName, tax_behavior: 'inclusive' }],
      }).throwOnError();
      const id = (placed as { transaction_id: string }).transaction_id;
      await db.rpc('process_stripe_payment_completion_with_bump', { session_id_param: session, product_id_param: course.id,
        customer_email_param: email, amount_total: 2299, currency_param: 'EUR' }).throwOnError();
      const { data: order } = await db.from('payment_transactions').update({ status: 'partially_refunded', refunded_amount: 700,
        stripe_payment_intent_id: 'pi_' + course.id.replaceAll('-', '') }).eq('id', id).select('order_number').single().throwOnError();

      await loginAsAdmin(page, admin.email, admin.password);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/${locale}/dashboard/payments?order=${order!.order_number}`);
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByTestId('order-amounts')).toHaveText(t.amounts);
      const conversion = dialog.getByRole('region', { name: t.section });
      await expect(conversion).toContainText(t.rate);
      await expect(conversion).toContainText(t.mid);
      await expect(dialog.getByText(t.refunded)).toBeVisible();
      await expect(dialog.getByText(t.left)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll').toBe(true);
      await conversion.scrollIntoViewIfNeeded();
      await shot(page, `${locale}-${width}-order`);

      await page.keyboard.press('Escape');
      await page.getByRole('row').filter({ hasText: email }).getByRole('button', { name: t.refund }).click();
      await page.getByRole('dialog').locator('#sf-refund-amount').fill('10');
      await expect(page.getByRole('dialog').getByText(t.part)).toBeVisible();
      await shot(page, `${locale}-${width}-refund`);
    } finally {
      await course.remove();
      await admin.cleanup();
      await restore();
    }
  });
}
