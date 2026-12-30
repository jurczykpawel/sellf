/**
 * Seller's course editor in the product form, on own products.
 * With SHOTS_DIR set it also saves the review screenshots.
 *
 * @see src/components/ProductFormModal/sections/CourseEditor.tsx
 */
import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { supabaseAdmin as db } from './helpers/admin-auth';
import { openFormSection } from './helpers/product-form';
import { tutorialAdmin } from './helpers/tutorials';
import { course, flat } from './unit/course/fixture';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import type { ProductContentConfig } from '@/types';

test.setTimeout(90_000);
test.use({ actionTimeout: 10_000 });

const products: string[] = [];
async function product(content_config: object): Promise<{ id: string; slug: string }> {
  const slug = `w527-${randomUUID()}`;
  const { data, error } = await db.from('products').insert({ name: slug, slug, description: 'w527', price: 49, currency: 'PLN', vat_rate: 23,
    is_active: true, content_delivery_type: 'content', content_config }).select('id').single();
  if (error) throw error;
  products.push(data.id);
  return { id: data.id, slug };
}
const stored = async (id: string) => {
  const { data, error } = await db.from('products').select('content_config,content_delivery_type').eq('id', id).single();
  if (error) throw error;
  return data as { content_config: ProductContentConfig; content_delivery_type: string };
};
test.afterAll(async () => { await db.from('products').delete().in('id', products); });

const form = pl.admin.products.form;
const t = form.course;
const editor = (page: Page) => page.getByTestId('course-editor');
const lesson = (page: Page, name: string | RegExp) => editor(page).locator('[data-testid="course-lesson"] > button', { hasText: name });
const announced = (page: Page) => editor(page).locator('[aria-live="polite"]');

async function open(page: Page, id: string, locale: 'pl' | 'en' = 'pl') {
  await page.goto(`/${locale}/dashboard/products?open=${id}`);
  const save = page.getByRole('button', { name: (locale === 'pl' ? pl : en).admin.products.form.updateProduct, exact: true });
  await expect(save).toBeVisible({ timeout: 30_000 });
  await expect(save).not.toHaveAttribute('aria-busy', 'true', { timeout: 30_000 });
  await openFormSection(page, (locale === 'pl' ? pl : en).admin.products.form.sections.delivery.title);
  return save;
}
async function save(page: Page) {
  await page.getByRole('button', { name: form.updateProduct, exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });
}

test.beforeEach(async ({ page }) => { await tutorialAdmin(page, 'course-editor', false); });

test('a flat product saved without touching the layout keeps its config', async ({ page }) => {
  const { id } = await product(flat());
  const before = await stored(id);
  await open(page, id);
  await expect(page.getByTestId('content-item')).toHaveCount(18);
  await expect(editor(page)).toHaveCount(0);
  await save(page);
  expect((await stored(id)).content_config).toEqual(before.content_config);
});

test('arranging 18 materials gives 18 lessons, the same materials and a course for the buyer', async ({ page }) => {
  const { id, slug } = await product(flat());
  const before = (await stored(id)).content_config;
  await open(page, id);
  await page.getByRole('button', { name: t.organize, exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('(18)');
  await expect(editor(page)).toHaveCount(0);
  await page.getByRole('button', { name: t.organizeConfirm, exact: true }).click();
  await expect(editor(page).getByTestId('course-lesson')).toHaveCount(18);
  await save(page);
  const after = (await stored(id)).content_config;
  expect(after.sections).toHaveLength(1);
  expect(after.sections![0].lessons).toHaveLength(18);
  expect(after.content_items).toEqual(before.content_items);
  await page.goto(`/pl/p/${slug}?preview=1`);
  await expect(page.getByRole('link', { name: /Material pl1\b/ }).first()).toBeVisible();
});

test('a lesson moved by keyboard keeps focus, is announced and numbering stays continuous', async ({ page }) => {
  const { id } = await product(course());
  await open(page, id);
  const toggle = lesson(page, 'Lesson 1');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const down = editor(page).getByRole('button', { name: `${t.down}: Lesson 1`, exact: true });
  await down.focus();
  await page.keyboard.press('Enter');
  await expect(down).toBeFocused();
  await expect(announced(page)).toHaveText('Lekcja 2 z 9');
  await editor(page).getByRole('combobox', { name: `${t.moveTo}: Lesson 1`, exact: true }).selectOption('pl-main');
  await editor(page).getByRole('button', { name: `${t.move}: Lesson 1`, exact: true }).click();
  await expect(toggle).toBeFocused();
  await expect(announced(page)).toHaveText('Lekcja 9 z 9');
  await expect(editor(page).locator('[data-testid="course-lesson"] > button')).toContainText(['01 · Lesson 2', '02 · Lesson 3', '03 · Lesson 4']);
  await save(page);
  const sections = (await stored(id)).content_config.sections!;
  expect(sections.map(s => s.lessons.length)).toEqual([2, 7, 3, 6]);
  expect((await stored(id)).content_config.content_items!.slice(0, 9).map(i => i.id)).toEqual(['pl2', 'pl3', 'pl4', 'pl5', 'pl6', 'pl7', 'pl8', 'pl9', 'pl1']);
});

test('adding, hiding, removing and linking a translation', async ({ page }) => {
  const config = course();
  config.sections![3].lessons.pop();
  config.content_items = config.content_items!.filter(item => item.id !== 'en9');
  const { id } = await product(config);
  await open(page, id);
  await editor(page).getByRole('combobox', { name: t.language }).selectOption('en');
  const main = editor(page).getByTestId('course-section').nth(1);
  await main.getByRole('button', { name: t.addLesson, exact: true }).click();
  await main.getByRole('combobox', { name: t.linkTranslation }).selectOption({ label: 'Lesson 9' });
  await main.getByRole('button', { name: t.addLesson, exact: true }).click();
  const title = main.getByRole('textbox', { name: t.lessonTitle });
  await expect(title).toBeFocused();
  await title.fill('Nine');
  // Choosing only marks (arrows on a closed list change the value on Windows); the button adds.
  const add = main.getByRole('button', { name: t.addMaterial, exact: true });
  await expect(add).toHaveAttribute('aria-disabled', 'true');
  await main.getByRole('combobox', { name: t.addMaterial }).focus();
  await main.getByRole('combobox', { name: t.addMaterial }).selectOption('prompt');
  await expect(main.getByTestId('course-item')).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(main.getByTestId('course-item')).toHaveCount(1);
  await expect(main.getByTestId('course-item')).toBeFocused();
  await expect(main.getByRole('combobox', { name: form.contentType })).toHaveValue('markdown_text');
  await expect(main.getByTestId('markdown-preview')).toBeVisible();
  await main.getByRole('checkbox', { name: t.visible }).uncheck();
  await lesson(page, 'Lesson 8').click();
  await main.getByRole('button', { name: `${t.removeLesson}: Lesson 8` }).click();
  await expect(page.getByRole('alertdialog')).toContainText('1 materiał');
  await page.getByRole('alertdialog').getByRole('button', { name: form.remove }).click();
  await save(page);
  const saved = (await stored(id)).content_config;
  const added = saved.sections![3].lessons.at(-1)!;
  expect(added).toMatchObject({ id: 'l9', title: 'Nine' });
  expect(saved.content_items!.find(item => item.id === added.item_ids[0])).toMatchObject({ is_active: false, type: 'markdown_text' });
  expect(saved.content_items!.some(item => item.id === 'en8')).toBe(false);
});

test('confirming a removal keeps what was typed while the question was open', async ({ page }) => {
  const { id } = await product(course());
  await open(page, id);
  await lesson(page, 'Lesson 1').click();
  await lesson(page, 'Lesson 2').click();
  await editor(page).getByRole('button', { name: `${t.removeLesson}: Lesson 1`, exact: true }).click();
  await editor(page).locator('#course-title-pl-l2').fill('Typed while asked');
  await page.getByRole('alertdialog').getByRole('button', { name: form.remove }).click();
  await expect(editor(page).locator('#course-title-pl-l2')).toHaveValue('Typed while asked');
  await editor(page).getByRole('button', { name: t.backToList }).click();
  await editor(page).locator('#course-title-pl-l2').fill('Gone with the layout');
  await editor(page).getByTestId('course-item').getByRole('textbox', { name: form.title }).fill('Material typed while asked');
  await page.getByRole('alertdialog').getByRole('button', { name: t.backToList }).click();
  await expect(page.getByTestId('content-item').first().getByPlaceholder(form.title)).toHaveValue('Material typed while asked');
});

test('a refused save opens the lesson of the wrong field and focuses it', async ({ page }) => {
  const { id } = await product(course());
  await open(page, id);
  await lesson(page, 'Lesson 5').click();
  const title = editor(page).getByRole('textbox', { name: t.lessonTitle });
  await title.fill('');
  await lesson(page, t.untitled).click();
  await editor(page).getByRole('combobox', { name: t.language }).selectOption('en');
  await page.getByRole('button', { name: form.updateProduct, exact: true }).click();
  await expect(title).toBeFocused();
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(editor(page).getByRole('alert')).toContainText('Wpisz tytuł');
});

test('after a 400 from the server the typed text stays and the named field gets focus', async ({ page }) => {
  const { id } = await product(course());
  await open(page, id);
  await editor(page).getByRole('textbox', { name: 'Sekcja 1' }).fill('Typed by the seller');
  await page.route(`**/api/v1/products/${id}`, route => route.request().method() === 'PATCH'
    ? route.fulfill({ status: 400, json: { error: { code: 'VALIDATION_ERROR', message: 'Validation failed', details: { _errors: ['content_config.sections.0.lessons.2.title: title_length'] } } } })
    : route.continue());
  await page.getByRole('button', { name: form.updateProduct, exact: true }).click();
  const title = editor(page).getByRole('textbox', { name: t.lessonTitle });
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Lesson 3');
  await expect(editor(page).getByRole('textbox', { name: 'Sekcja 1' })).toHaveValue('Typed by the seller');
});

test('after a 409 the seller is told the product changed and keeps what they typed', async ({ page }) => {
  const { id } = await product(course());
  await open(page, id);
  await editor(page).getByRole('textbox', { name: 'Sekcja 1' }).fill('Typed by the seller');
  expect((await db.from('products').update({ description: 'changed by an agent' }).eq('id', id)).error).toBeNull();
  await page.getByRole('button', { name: form.updateProduct, exact: true }).click();
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: pl.admin.products.staleProductError })).toBeVisible();
  await expect(editor(page).getByRole('textbox', { name: 'Sekcja 1' })).toHaveValue('Typed by the seller');
});

test('back to the list asks first and saves a plain product without sections', async ({ page }) => {
  const { id } = await product(course());
  await open(page, id);
  await editor(page).getByRole('button', { name: t.backToList }).click();
  await expect(page.getByRole('alertdialog')).toContainText('(18)');
  await page.getByRole('alertdialog').getByRole('button', { name: t.backToList }).click();
  await expect(page.getByTestId('content-item')).toHaveCount(18);
  await save(page);
  const saved = (await stored(id)).content_config;
  expect(saved).not.toHaveProperty('sections');
  expect(saved.content_items).toEqual(course().content_items);
});

test('choosing a redirect asks first; refusing keeps the course, agreeing removes it', async ({ page }) => {
  const { id } = await product(course());
  await open(page, id);
  const type = page.getByRole('combobox', { name: form.contentDeliveryType });
  await type.selectOption('redirect');
  await expect(page.getByRole('alertdialog')).toContainText('18 materiałów');
  await page.getByRole('button', { name: t.keepCourse }).click();
  await expect(type).toHaveValue('content');
  await expect(editor(page)).toBeVisible();
  await type.selectOption('redirect');
  await page.getByRole('button', { name: t.removeCourse }).click();
  await page.getByRole('textbox', { name: form.redirectUrl }).fill('https://example.com/w527');
  await save(page);
  expect(await stored(id)).toEqual({ content_delivery_type: 'redirect', content_config: { redirect_url: 'https://example.com/w527' } });
});

for (const theme of ['light', 'dark'] as const) {
  for (const width of [390, 1440]) {
    test(`editor fits, has 44px targets and passes axe (${theme}, ${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(value => localStorage.setItem('sf_theme', value), theme);
      const { id } = await product(course());
      await open(page, id);
      await lesson(page, 'Lesson 3').click();
      const small = await editor(page).locator('button:visible, select:visible, input:visible:not([type="checkbox"])').evaluateAll(nodes => nodes
        .filter(node => !node.closest('[data-testid*="video-options"]'))
        .map(node => ({ name: node.getAttribute('aria-label') || node.textContent, box: node.getBoundingClientRect() }))
        .filter(({ box }) => box.height < 43.5 || box.width < 43.5).map(({ name }) => name));
      expect(small).toEqual([]);
      // Nothing of the editor sticks out of it, and it fits the screen.
      const sticking = await editor(page).evaluate(root => {
        const edge = root.getBoundingClientRect().right + 1;
        return [root, ...root.querySelectorAll('*')].filter(node => node.getBoundingClientRect().right > Math.min(edge, window.innerWidth + 1))
          .map(node => `${node.tagName} ${node.textContent?.slice(0, 40)}`);
      });
      expect(sticking).toEqual([]);
      // The product name and address in the heading wrap instead of widening the dialog.
      const heading = await page.getByRole('dialog').getByRole('heading').first().evaluate(node =>
        [node, ...node.querySelectorAll('*')].filter(part => part.getBoundingClientRect().right > node.closest('[role="dialog"]')!.getBoundingClientRect().right).length);
      expect(heading).toBe(0);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const axe = await new AxeBuilder({ page }).include('[data-testid="course-editor"]').withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(axe.violations.map(v => `${v.id}: ${v.nodes.map(n => n.html).join(' ')}`)).toEqual([]);
      if (process.env.SHOTS_DIR) {
        // The dialog scrolls inside; a tall viewport shows the whole editor in one picture.
        await page.setViewportSize({ width, height: width < 500 ? 3200 : 2800 });
        await editor(page).screenshot({ path: `${process.env.SHOTS_DIR}/edytor-${width}-${theme}.png` });
        if (width === 390 && theme === 'light') {
          // The two pictures of the seller guide.
          for (const locale of ['pl', 'en'] as const) {
            await page.setViewportSize({ width: 800, height: 1800 });
            await open(page, id, locale);
            await editor(page).locator('[data-testid="course-lesson"] > button', { hasText: 'Lesson 3' }).click();
            await editor(page).getByTestId('course-section').first().screenshot({ path: `${process.env.SHOTS_DIR}/course-editor-${locale}.png` });
          }
        }
      }
    });
  }
}
