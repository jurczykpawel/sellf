import { describe, expect, it } from 'vitest';
import { validateCourse } from '@/lib/course/schema';
import { validateCreateProduct, validateUpdateProduct } from '@/lib/validations/product';
import { mapApiInputToProductRow } from '@/lib/api/dto/product';
import type { ContentItem, ProductContentConfig } from '@/types';
import { course, flat } from './fixture';

function changed(change: (c: ProductContentConfig, items: ContentItem[]) => void) {
  const config = course();
  change(config, config.content_items!);
  return validateCourse(config);
}
const markdown = (text: string) => changed((_, items) => { items[0] = { ...items[0], type: 'markdown_text', config: { markdown: text } }; });

describe('course validation', () => {
  it('accepts the 18 lesson course', () => expect(validateCourse(course())).toEqual({}));

  it.each<[string, string, (c: ProductContentConfig, items: ContentItem[]) => void]>([
    ['sections.0.lessons.0.item_ids.0', 'unknown_item', c => { c.sections![0].lessons[0].item_ids = ['ghost']; }],
    ['sections.0.lessons.1.item_ids.0', 'duplicate_reference', c => { c.sections![0].lessons[1].item_ids = ['pl1']; }],
    ['content_items.18', 'unassigned_item', (_, items) => { items.push({ ...items[0], id: 'spare' }); }],
    ['content_items.1.id', 'duplicate_id', (_, items) => { items[1].id = 'pl1'; }],
    ['sections.1.id', 'duplicate_id', c => { c.sections![1].id = 'pl-start'; }],
    ['sections.0.lessons.1.id', 'duplicate_id', c => { c.sections![0].lessons[1].id = 'l1'; }],
    ['sections', 'too_many', c => { c.sections!.push(...Array.from({ length: 47 }, (_, i) => ({ id: `s${i}`, lang: 'pl' as const, title: 'S', lessons: [] }))); }],
    ['sections', 'too_many_lessons', c => { c.sections![0].lessons = Array.from({ length: 301 }, (_, i) => ({ id: `n${i}`, title: 'N', item_ids: ['pl1'] })); }],
    ['content_items', 'too_many', (c, items) => { c.content_items = Array(501).fill(items[0]); }],
    ['sections.0.lessons.0.item_ids', 'lesson_items_count', c => { c.sections![0].lessons[0].item_ids = []; }],
    ['sections.0.lang', 'invalid_value', c => { (c.sections![0] as { lang: string }).lang = 'de'; }],
    ['sections.0', 'unknown_key', c => { (c.sections![0] as unknown as Record<string, unknown>).extra = 1; }],
    ['content_items.0.title', 'title_length', (_, items) => { items[0].title = 'x'.repeat(201); }],
    ['content_items.0.type', 'invalid_value', (_, items) => { items[0].type = 'hosted_video'; }],
    ['content_items.0.is_active', 'invalid_type', (_, items) => { delete (items[0] as Partial<ContentItem>).is_active; }],
    ['content_items.0.config.url', 'invalid_url', (_, items) => { items[0] = { ...items[0], type: 'external_link', config: { url: 'http://example.com' } }; }],
    ['content_items.0.config.url', 'invalid_url', (_, items) => { items[0] = { ...items[0], type: 'external_link', config: { url: 'https://name@example.com' } }; }],
    ['content_items.0.config.embed_url', 'invalid_url', (_, items) => { items[0] = { ...items[0], type: 'video_embed', config: { embed_url: 'https://example.com/film' } }; }],
    ['content_items.0.config.download_url', 'invalid_url', (_, items) => { items[0] = { ...items[0], type: 'download_link', config: { download_url: 'https://untrusted.example/f.zip' } }; }],
    ['content_items.0.config.thumbnail_url', 'invalid_url', (_, items) => { items[0].config.thumbnail_url = '/local.png'; }],
  ])('reports %s: %s', (path, code, change) => {
    expect(changed(change)[path]).toContain(code);
  });

  it('refuses a document above 768 KiB', () => {
    expect(changed(c => { (c as Record<string, unknown>).localized = 'ż'.repeat(400_000); })['']).toContain('too_large');
  });

  it.each([
    ['![Frame](http://example.com/a.png)', 'invalid_image'],
    ['![](https://example.com/a.png)', 'invalid_image'],
    ['![Frame][ref]\n\n[ref]: /a.png', 'invalid_image'],
    ['| a |\n| - |\n| ![x](data:image/png;base64,AA) |', 'invalid_image'],
  ])('checks markdown %j', (text, code) => {
    expect(markdown(text)['content_items.0.config.markdown']).toContain(code);
  });

  it('leaves links and addresses in lesson text as in an ordinary product', () => {
    expect(markdown('Pisz: takeos@techskills.academy, www.example.com, [Docs](http://example.com)')).toEqual({});
  });

  it('accepts HTTPS images and image syntax shown as code', () => {
    expect(markdown('![Frame](https://any.example.net/a.png)\n\n```text\n![](http://example.com/a.png)\n```')).toEqual({});
  });

  it('applies course rules to an ordinary product save', () => {
    const broken = course();
    broken.sections![0].lessons[0].item_ids = ['ghost'];
    const update = validateUpdateProduct(mapApiInputToProductRow({ content_config: broken }, 'update'));
    expect(update.errors).toContain('content_config.sections.0.lessons.0.item_ids.0: unknown_item');
    const create = validateCreateProduct({ name: 'Course', slug: 'course-w522', description: 'd', price: 10, content_config: broken });
    expect(create.errors).toContain('content_config.sections.0.lessons.0.item_ids.0: unknown_item');
    expect(validateUpdateProduct(mapApiInputToProductRow({ content_config: course() }, 'update')).errors).toEqual([]);
  });

  it('refuses a course on another delivery type', () => {
    expect(validateUpdateProduct({ content_delivery_type: 'redirect', content_config: course() }).errors)
      .toContain('content_config.sections: require content delivery');
  });

  it('leaves products without sections as before', () => {
    const loose = flat();
    loose.content_items![0].title = 'x'.repeat(500);
    for (const sections of [undefined, []]) {
      expect(validateUpdateProduct({ content_config: { ...loose, sections } }).errors).toEqual([]);
    }
  });
});
