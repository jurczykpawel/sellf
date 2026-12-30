import type { ContentItem, CourseSection, ProductContentConfig } from '@/types';

export const LANGS = ['pl', 'en'] as const;

function material(id: string, n: number): ContentItem {
  const config = [
    { embed_url: 'https://youtu.be/AbC123xYz_0', autoplay: true, legacy_flag: 'kept' },
    { markdown: `# Lesson ${n}\n\n![Frame](https://img.example.org/${id}.webp)` },
    { url: 'https://docs.example.com/page', button_label: 'Open' },
  ][n % 3];
  const type = (['video_embed', 'markdown_text', 'external_link'] as const)[n % 3];
  return { id, type, title: `Material ${id}`, config, order: n, is_active: n !== 4 };
}

/** 18 lessons (9 PL, 9 EN), one material each, two sections per language. */
export function course(): ProductContentConfig {
  const sections: CourseSection[] = [];
  const items: ContentItem[] = [];
  for (const lang of LANGS) {
    for (const [name, from, to] of [['start', 1, 3], ['main', 4, 9]] as const) {
      const lessons = [];
      for (let n = from; n <= to; n++) {
        items.push(material(`${lang}${n}`, n));
        lessons.push({ id: `l${n}`, title: `Lesson ${n}`, item_ids: [`${lang}${n}`] });
      }
      sections.push({ id: `${lang}-${name}`, lang, title: name, lessons });
    }
  }
  items.forEach((item, index) => { item.order = index + 1; });
  return { sections, content_items: items, localized: { pl: { note: 'kept' } } } as ProductContentConfig;
}

export function flat(): ProductContentConfig {
  const { sections: _sections, ...rest } = course();
  return rest;
}
