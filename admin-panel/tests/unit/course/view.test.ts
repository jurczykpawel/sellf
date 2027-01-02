// @vitest-environment happy-dom
/**
 * Course screen rules: what a buyer receives, lesson order, languages, reading time and lesson text.
 * @see lib/course/view.ts
 * @see lib/services/product-content-config.ts
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';

import MarkdownContent from '@/components/MarkdownContent';
import { courseView, lessonTime } from '@/lib/course/view';
import { buyerContentConfig } from '@/lib/services/product-content-config';
import messages from '@/messages/pl.json';
import type { ContentItem, ProductContentConfig } from '@/types';

const text = (id: string, markdown = 'Tekst', extra: Partial<ContentItem> = {}): ContentItem =>
  ({ id, type: 'markdown_text', title: id, config: { markdown }, order: 1, is_active: true, ...extra });
const lesson = (id: string, ...item_ids: string[]) => ({ id, title: `Lekcja ${id}`, item_ids });
const section = (id: string, lang: 'pl' | 'en', ...lessons: ReturnType<typeof lesson>[]) => ({ id, lang, title: `Sekcja ${id}`, lessons });
const config: ProductContentConfig = {
  content_items: [text('a'), text('off', 'kanarek', { is_active: false }), text('b'), text('c'), text('e')],
  sections: [
    section('s1', 'pl', lesson('one', 'a', 'off'), lesson('hidden', 'off')),
    section('empty', 'pl', lesson('gone', 'off')),
    section('s2', 'pl', lesson('two', 'b'), lesson('three', 'c')),
    section('s3', 'en', lesson('two', 'e')),
  ],
};
// `off` is referenced several times above; the stored validator refuses that, so give each its own.
config.content_items!.push(text('off2', 'kanarek', { is_active: false }), text('off3', 'kanarek', { is_active: false }));
config.sections![0].lessons[1].item_ids = ['off2'];
config.sections![1].lessons[0].item_ids = ['off3'];

describe('what a buyer receives', () => {
  it('keeps active materials only and drops the lessons and sections left empty', () => {
    const result = buyerContentConfig(config)!;
    expect(JSON.stringify(result)).not.toContain('kanarek');
    expect(result.content_items!.map(item => item.id)).toEqual(['a', 'b', 'c', 'e']);
    expect(result.sections!.map(s => [s.id, s.lessons.map(l => [l.id, l.item_ids])])).toEqual([
      ['s1', [['one', ['a']]]], ['s2', [['two', ['b']], ['three', ['c']]]], ['s3', [['two', ['e']]]],
    ]);
  });

  it('stays a course with no sections when every material is hidden', () => {
    const result = buyerContentConfig({ content_items: [text('a', 'x', { is_active: false })], sections: [section('s', 'pl', lesson('l', 'a'))] })!;
    expect(result).toEqual({ content_items: [], sections: [] });
  });

  it('keeps a plain list plain and a redirect untouched', () => {
    expect(buyerContentConfig({ content_items: [text('a')], sections: [] })).toEqual({ content_items: [text('a')] });
    expect(buyerContentConfig({ redirect_url: 'https://example.com/x' })).toEqual({ redirect_url: 'https://example.com/x' });
    expect(buyerContentConfig(null)).toBeNull();
  });

  it.each([
    ['a lesson without a title', { sections: [{ id: 's', lang: 'pl', title: 'S', lessons: [{ id: 'l', item_ids: ['a'] }] }] }],
    ['sections that are not a list', { sections: 'x' }],
    ['a reference to a missing material', { sections: [section('s', 'pl', lesson('l', 'a', 'nope'))] }],
  ])('sends no material for %s', (_name, broken) => {
    const result = buyerContentConfig({ content_items: [text('a', 'kanarek')], ...broken } as unknown as ProductContentConfig);
    expect(result).toEqual({ course_error: true });
  });
});

describe('lessons on screen', () => {
  const shown = buyerContentConfig(config)!;

  it('numbers lessons through the sections and finds the neighbours across them', () => {
    const view = courseView(shown, 'pl', 'two');
    expect(view.lessons.map(l => [l.id, l.number, l.sectionTitle])).toEqual([['one', 1, 'Sekcja s1'], ['two', 2, 'Sekcja s2'], ['three', 3, 'Sekcja s2']]);
    expect([view.previous?.id, view.current?.id, view.next?.id]).toEqual(['one', 'two', 'three']);
    expect(courseView(shown, 'pl', 'one').previous).toBeUndefined();
    expect(courseView(shown, 'pl', 'three').next).toBeUndefined();
  });

  it('opens the same lesson in the other language and says why it cannot', () => {
    expect(courseView(shown, 'en', 'two').current?.items.map(item => item.id)).toEqual(['e']);
    expect(courseView(shown, 'en', 'three')).toMatchObject({ current: undefined, notice: 'untranslated' });
    expect(courseView(shown, 'en', 'nope')).toMatchObject({ current: undefined, notice: 'unknown' });
    expect(courseView(shown, 'en', null)).toMatchObject({ current: undefined, notice: null, languages: ['pl', 'en'] });
    expect(courseView({ ...shown, sections: shown.sections!.slice(0, 1) }, 'en', 'one')).toMatchObject({ lessons: [], notice: null, languages: ['pl'] });
  });

  it('counts reading time from words, falls back to the film duration', () => {
    const words = (count: number) => Array.from({ length: count }, () => 'słowo').join(' ');
    expect(lessonTime([text('a', words(3))])).toBe(1);
    expect(lessonTime([text('a', words(401))])).toBe(2);
    expect(lessonTime([text('a', words(300)), text('b', `## ${words(300)}`)])).toBe(3);
    const video: ContentItem = { id: 'v', type: 'video_embed', title: 'v', config: { duration: '12:30' }, order: 1, is_active: true };
    expect(lessonTime([video])).toBe('12:30');
    expect(lessonTime([{ ...video, config: {} }])).toBeNull();
  });
});

describe('lesson text', () => {
  const render = (markdown: string, headingLevel?: 2 | 3) => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(createElement(NextIntlClientProvider, {
      locale: 'pl', messages,
      children: createElement(MarkdownContent, { children: markdown, course: headingLevel && { headingLevel } }),
    }));
    return host;
  };
  const tags = (host: HTMLElement) => Array.from(host.querySelectorAll('h1,h2,h3,h4,h5,h6'), h => h.tagName);

  it('moves headings under the material title and marks the second level for the lesson outline', () => {
    const host = render('# A\n\n## B\n\n### C', 3);
    expect(tags(host)).toEqual(['H3', 'H4', 'H5']);
    expect(host.querySelector('h4')!.hasAttribute('data-outline')).toBe(true);
    expect(host.querySelector('h4')!.id).not.toBe('');
    expect(tags(render('# A\n\n## B', 2))).toEqual(['H2', 'H3']);
    expect(tags(render('# A\n\n## B'))).toEqual(['H1', 'H2']);
  });

  it('loads an HTTPS image lazily without a referrer and shows the description of any other', () => {
    const image = render('![Kadr](https://img.example.org/a.webp)', 3).querySelector('img')!;
    expect([image.getAttribute('loading'), image.getAttribute('referrerpolicy'), image.alt]).toEqual(['lazy', 'no-referrer', 'Kadr']);
    expect(image.className).toContain('max-w-full');
    for (const source of ['http://img.example.org/a.webp', '/a.webp', 'https://u:p@img.example.org/a.webp', 'data:image/png;base64,AA']) {
      const host = render(`![Opis obrazu](${source})`, 3);
      expect(host.querySelector('img'), source).toBeNull();
      expect(host.textContent).toContain('Opis obrazu');
    }
    expect(render('![Kadr](/a.webp)').querySelector('img')).not.toBeNull();
  });
});
