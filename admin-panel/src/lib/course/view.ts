/**
 * What the course screen shows, from the config a buyer receives.
 *
 * @see lib/services/product-content-config.ts
 * @see docs/agents/features/course-content.md
 */
import type { ContentItem, CourseSection, ProductContentConfig } from '@/types';

export type CourseLang = CourseSection['lang'];

export interface ShownLesson {
  id: string;
  title: string;
  sectionId: string;
  sectionTitle: string;
  /** Position in the language, counted through all sections. */
  number: number;
  items: ContentItem[];
}

export function courseView(config: ProductContentConfig, lang: CourseLang, lessonId: string | null) {
  const byId = new Map(config.content_items?.map(item => [item.id, item]));
  const sections = config.sections ?? [];
  const lessons: ShownLesson[] = sections
    .filter(section => section.lang === lang)
    .flatMap(section => section.lessons.map(lesson => ({ lesson, section })))
    .map(({ lesson, section }, index) => ({
      id: lesson.id, title: lesson.title, sectionId: section.id, sectionTitle: section.title, number: index + 1,
      // The order of the references is the order on screen.
      items: lesson.item_ids.map((id, order) => ({ ...byId.get(id)!, order })),
    }));
  const languages = (['pl', 'en'] as const).filter(code => sections.some(section => section.lang === code && section.lessons.length > 0));
  const at = lessons.findIndex(lesson => lesson.id === lessonId);
  const elsewhere = sections.some(section => section.lessons.some(lesson => lesson.id === lessonId));
  return {
    lessons,
    languages,
    current: lessons[at],
    previous: at > 0 ? lessons[at - 1] : undefined,
    next: at >= 0 ? lessons[at + 1] : undefined,
    notice: lessonId === null || at >= 0 || lessons.length === 0 ? null : elsewhere ? 'untranslated' as const : 'unknown' as const,
  };
}

/** Minutes to read the text (200 words a minute), else the film duration the seller typed, else nothing. */
export function lessonTime(items: ContentItem[]): number | string | null {
  const words = items
    .filter(item => item.type === 'markdown_text')
    .flatMap(item => item.config.markdown?.split(/\s+/) ?? [])
    .filter(word => /[\p{L}\p{N}]/u.test(word)).length;
  if (words) return Math.max(1, Math.round(words / 200));
  return items.find(item => item.type === 'video_embed')?.config?.duration ?? null;
}
