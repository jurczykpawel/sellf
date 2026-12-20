/**
 * E2E: "Duplicate" of a bundle keeps its composition.
 * The copy opens with the original's components, categories and tags; saving it creates a NEW
 * bundle that carries them, and the original keeps its own.
 */
import { expect, test } from '@playwright/test';
import { createTestAdmin, loginAsAdmin, supabaseAdmin } from './helpers/admin-auth';

test.describe('Duplicate a bundle', () => {
  test.setTimeout(90_000);
  const ts = Date.now();
  const names = { a: `Dup Comp A ${ts}`, b: `Dup Comp B ${ts}`, bundle: `Dup Bundle ${ts}` };
  const slugs = { a: `dup-comp-a-${ts}`, b: `dup-comp-b-${ts}`, bundle: `dup-bundle-${ts}`, copy: `dup-bundle-copy-${ts}`, cat: `dup-cat-${ts}`, tag: `dup-tag-${ts}` };
  let admin: Awaited<ReturnType<typeof createTestAdmin>>;
  let ids: { a: string; b: string; bundle: string; cat: string; tag: string };

  test.beforeAll(async () => {
    admin = await createTestAdmin('dup-bundle');
    const product = async (name: string, slug: string, extra: Record<string, unknown> = {}) => {
      const { data, error } = await supabaseAdmin.from('products')
        .insert({ name, slug, price: 50, currency: 'USD', description: name, icon: '📘', is_active: true, content_delivery_type: 'content', content_config: { content_items: [] }, ...extra })
        .select('id').single();
      if (error) throw error;
      return data.id as string;
    };
    const a = await product(names.a, slugs.a);
    const b = await product(names.b, slugs.b);
    const bundle = await product(names.bundle, slugs.bundle, { is_bundle: true, price: 80 });
    const { data: cat, error: eCat } = await supabaseAdmin.from('categories').insert({ name: `Dup cat ${ts}`, slug: slugs.cat }).select('id').single();
    if (eCat) throw eCat;
    const { data: tag, error: eTag } = await supabaseAdmin.from('tags').insert({ name: `Dup tag ${ts}`, slug: slugs.tag }).select('id').single();
    if (eTag) throw eTag;
    for (const r of [
      await supabaseAdmin.from('bundle_items').insert([
        { bundle_product_id: bundle, component_product_id: a, display_order: 0 },
        { bundle_product_id: bundle, component_product_id: b, display_order: 1 },
      ]),
      await supabaseAdmin.from('product_categories').insert({ product_id: bundle, category_id: cat.id }),
      await supabaseAdmin.from('product_tags').insert({ product_id: bundle, tag_id: tag.id }),
    ]) if (r.error) throw r.error;
    ids = { a, b, bundle, cat: cat.id, tag: tag.id };
  });

  test.afterAll(async () => {
    const { data: copy } = await supabaseAdmin.from('products').select('id').eq('slug', slugs.copy).maybeSingle();
    for (const id of [copy?.id, ids?.bundle].filter(Boolean) as string[]) {
      await supabaseAdmin.from('bundle_items').delete().eq('bundle_product_id', id);
      await supabaseAdmin.from('product_categories').delete().eq('product_id', id);
      await supabaseAdmin.from('product_tags').delete().eq('product_id', id);
      await supabaseAdmin.from('products').delete().eq('id', id);
    }
    if (ids) {
      await supabaseAdmin.from('products').delete().in('id', [ids.a, ids.b]);
      await supabaseAdmin.from('categories').delete().eq('id', ids.cat);
      await supabaseAdmin.from('tags').delete().eq('id', ids.tag);
    }
    await admin?.cleanup();
  });

  test('the copy of a bundle is saved with the same components, category and tag', async ({ page }) => {
    await loginAsAdmin(page, admin.email, admin.password);
    await page.goto('/pl/dashboard/products', { waitUntil: 'domcontentloaded', timeout: 60000 });
    const row = page.locator('tr').filter({ hasText: names.bundle });
    await expect(row).toBeVisible({ timeout: 15000 });
    await row.locator('button[aria-expanded]').click();
    await page.locator('button').filter({ hasText: /^Duplikuj$|^Duplicate$/i }).first().click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('input#name')).toHaveValue(`[COPY] ${names.bundle}`, { timeout: 10000 });
    await dialog.locator('input#slug').fill(slugs.copy);

    // The components read from the original: the publish checklist accepts the bundle.
    await expect(dialog.locator('[data-checklist-key="bundle-components"]')).toHaveAttribute('data-checklist-ok', 'true', { timeout: 10000 });
    const publish = dialog.getByRole('button', { name: /Publikuj/ });
    await expect(publish).toBeEnabled({ timeout: 10000 });
    await publish.click();
    await expect(page.getByText(/został pomyślnie utworzony/i)).toBeVisible({ timeout: 15000 });

    const copy = await expect.poll(async () => (await supabaseAdmin.from('products').select('id').eq('slug', slugs.copy).maybeSingle()).data?.id, { timeout: 10000 }).toBeTruthy()
      .then(async () => (await supabaseAdmin.from('products').select('id, is_bundle').eq('slug', slugs.copy).single()).data!);
    expect(copy.id).not.toBe(ids.bundle);
    expect(copy.is_bundle).toBe(true);

    const componentsOf = async (id: string) => ((await supabaseAdmin.from('bundle_items').select('component_product_id, display_order').eq('bundle_product_id', id).order('display_order')).data ?? []).map(r => r.component_product_id);
    expect(await componentsOf(copy.id)).toEqual([ids.a, ids.b]);
    expect(await componentsOf(ids.bundle)).toEqual([ids.a, ids.b]);
    const cats = (await supabaseAdmin.from('product_categories').select('category_id').eq('product_id', copy.id)).data ?? [];
    const tags = (await supabaseAdmin.from('product_tags').select('tag_id').eq('product_id', copy.id)).data ?? [];
    expect(cats.map(c => c.category_id)).toEqual([ids.cat]);
    expect(tags.map(t => t.tag_id)).toEqual([ids.tag]);
  });
});
