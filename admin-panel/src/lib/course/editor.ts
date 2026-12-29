/**
 * What the seller's course editor asks of `applyCourseOps`, and where a validation error belongs.
 *
 * @see components/ProductFormModal/sections/CourseEditor.tsx
 */
import type { CourseOperation } from '@/lib/course/apply';
import type { CourseErrors } from '@/lib/course/schema';
import type { ContentItem, CourseLesson, CourseSection, ProductContentConfig } from '@/types';

export type CourseLang = CourseSection['lang'];
type Config = Pick<ProductContentConfig, 'sections' | 'content_items'>;

export const newId = (prefix: 's' | 'l' | 'm') => `${prefix}-${crypto.randomUUID().slice(0, 12)}`;

export const lessonsOf = (config: Config, lang: CourseLang): CourseLesson[] =>
  (config.sections ?? []).filter(section => section.lang === lang).flatMap(section => section.lessons);

/** Gives a new identifier to a material saved without one or with a repeated one: lessons point by id. */
export function withIds<T extends Config>(config: T): T {
  const seen = new Set<string>();
  const content_items = (config.content_items ?? []).map(item => {
    const id = item.id && !seen.has(item.id) ? item.id : newId('m');
    seen.add(id);
    return { ...item, id };
  });
  return { ...config, content_items };
}

/** One section and one lesson per material, in the order of the list. */
export function organizeOp(config: Config, lang: CourseLang, sectionTitle: string): CourseOperation {
  const lessons = (config.content_items ?? []).map(item => ({ id: newId('l'), title: item.title, item_ids: [item.id] }));
  return { op: 'organize', sections: [{ id: newId('s'), lang, title: sectionTitle, lessons }], item_titles: [] };
}

export type MoveTarget = { sectionId: string } | { lang: CourseLang; lessonId: string; itemId?: string };

/** One step up or down among siblings; null at the end of the parent. */
export function moveOp(config: Config, target: MoveTarget, step: -1 | 1): CourseOperation | null {
  const sections = config.sections ?? [];
  // `before_id` of the new place: the previous sibling, or the one after the next.
  const before = (ids: string[], id: string) => {
    const to = ids.indexOf(id) + step;
    return to < 0 || to >= ids.length ? undefined : ids[step < 0 ? to : to + 1] ?? null;
  };
  if ('sectionId' in target) {
    const lang = sections.find(section => section.id === target.sectionId)?.lang;
    const before_id = before(sections.filter(section => section.lang === lang).map(section => section.id), target.sectionId);
    return before_id === undefined ? null : { op: 'move_section', id: target.sectionId, before_id };
  }
  const { lang, lessonId, itemId } = target;
  const section = sections.find(s => s.lang === lang && s.lessons.some(l => l.id === lessonId));
  if (!section) return null;
  if (itemId) {
    const before_id = before(section.lessons.find(l => l.id === lessonId)!.item_ids, itemId);
    return before_id === undefined ? null : { op: 'move_item', id: itemId, lang, lesson_id: lessonId, before_id };
  }
  const before_id = before(section.lessons.map(l => l.id), lessonId);
  return before_id === undefined ? null : { op: 'move_lesson', lang, id: lessonId, section_id: section.id, before_id };
}

export function lessonNumber(config: Config, lang: CourseLang, lessonId: string): { n: number; total: number } {
  const lessons = lessonsOf(config, lang);
  return { n: lessons.findIndex(lesson => lesson.id === lessonId) + 1, total: lessons.length };
}

/** Lessons of the other language that `lang` has no translation of. */
export function translationChoices(config: Config, lang: CourseLang): CourseLesson[] {
  const own = new Set(lessonsOf(config, lang).map(lesson => lesson.id));
  return lessonsOf(config, lang === 'pl' ? 'en' : 'pl').filter(lesson => !own.has(lesson.id));
}

/** An error tied to identifiers, so it stays with its field when things move. */
export interface CourseFieldError {
  /** `section:{id}:title`, `lesson:{lang}:{id}:title|item_ids`, `item:{id}:title|url|markdown|…` or `course`. */
  field: string;
  code: string;
  lang?: CourseLang;
  sectionId?: string;
  lessonId?: string;
}

const ADDRESS_KEYS = ['embed_url', 'download_url', 'url'];

export function fieldErrors(config: Config, errors: CourseErrors): CourseFieldError[] {
  const sections = config.sections ?? [];
  const items: ContentItem[] = config.content_items ?? [];
  return Object.entries(errors).flatMap(([path, codes]) => codes.map((code): CourseFieldError => {
    const [root, index, ...rest] = path.split('.');
    if (root === 'sections' && sections[Number(index)]) {
      const section = sections[Number(index)];
      const at = { code, lang: section.lang, sectionId: section.id };
      const lesson = rest[0] === 'lessons' ? section.lessons[Number(rest[1])] : undefined;
      if (lesson) return { field: `lesson:${section.lang}:${lesson.id}:${rest[2] === 'title' ? 'title' : 'item_ids'}`, ...at, lessonId: lesson.id };
      return { field: `section:${section.id}:title`, ...at };
    }
    if (root === 'content_items' && items[Number(index)]) {
      const item = items[Number(index)];
      const key = rest.at(-1) ?? 'title';
      const field = `item:${item.id}:${ADDRESS_KEYS.includes(key) ? 'url' : key}`;
      for (const section of sections) {
        const lesson = section.lessons.find(l => l.item_ids.includes(item.id));
        if (lesson) return { field, code, lang: section.lang, sectionId: section.id, lessonId: lesson.id };
      }
      return { field, code };
    }
    return { field: 'course', code };
  }));
}

/** Course errors of a refused save: `content_config.<path>` keys and `content_config.<path>: codes` lines. */
export function serverCourseErrors(details: Record<string, string[]> | undefined): CourseErrors {
  const errors: CourseErrors = {};
  const add = (key: string, codes: string[]) => {
    const match = /^content_config(?:\.(.*))?$/.exec(key);
    if (match) errors[match[1] ?? ''] = codes;
  };
  for (const [key, messages] of Object.entries(details ?? {})) add(key, messages);
  for (const line of details?._errors ?? []) {
    const [key, codes] = line.split(': ');
    if (codes) add(key, codes.split(', '));
  }
  return errors;
}
