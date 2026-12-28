import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createTestUser, setAuthSession, supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { checkAccessibility } from './helpers/axe';

test('buyer reads and copies Markdown instructions on phone and desktop', async ({ page, context }, info) => {
  test.setTimeout(120_000);
  const slug = 'guide-' + randomUUID();
  const source = 'echo ' + 'abc'.repeat(48) + '\n  echo "<done>"\n';
  const columns = Array.from({ length: 10 }, (_, i) => 'Version' + i).join('|');
  const markdown = ['1. Open a terminal\n2. Run this command', '```sh\n' + source + '```',
    '3. Check the version', columns + '\n' + '---|'.repeat(10) + '\n' + columns,
    '- [x] Installed\n- [ ] Verified', 'End of instructions'].join('\n\n');
  const buyer = await createTestUser(slug);
  const product = await supabaseAdmin.from('products').insert({ name: 'Installation', slug, price: 40,
    currency: 'PLN', is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config: {
      content_items: [{ id: 'guide', type: 'markdown_text', title: 'Setup', order: 1, is_active: true, config: { markdown } }],
    } }).select('id').single();
  try {
    expect(product.error).toBeNull();
    expect((await supabaseAdmin.from('user_product_access').insert({ product_id: product.data!.id, user_id: buyer.userId })).error).toBeNull();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await acceptAllCookies(page);
    await setAuthSession(page, buyer.email, buyer.password);
    for (const theme of ['light', 'dark']) {
      await page.goto('/en/p/' + slug);
      await page.evaluate(t => localStorage.setItem('sf_theme', t), theme);
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto('/en/p/' + slug);
        const end = page.getByText('End of instructions');
        await expect(end).toBeVisible();
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        await page.screenshot({ path: info.outputPath(theme + width + '.png'), fullPage: true });
        await checkAccessibility(page, { excludeSelectors: ['#cc-main'] });
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        const brand = page.locator('a[href$="?ref=product"]');
        expect.soft((await brand.boundingBox())!.y).toBeGreaterThanOrEqual(await end.evaluate(el => el.getBoundingClientRect().bottom));
        const copy = page.getByRole('button', { name: 'Copy code' });
        if (width === 390) {
          const table = page.getByRole('region', { name: /Scroll sideways/ });
          await table.press('ArrowRight');
          await expect.poll(() => table.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
        }
        await copy.click();
        await expect(page.getByText('Copied', { exact: true })).toBeVisible();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(source);
      }
    }
  } finally {
    if (product.data) {
      await supabaseAdmin.from('user_product_access').delete().eq('product_id', product.data.id);
      await supabaseAdmin.from('products').delete().eq('id', product.data.id);
    }
    await buyer.cleanup();
  }
});
