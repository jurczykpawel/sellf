/**
 * Course operations on a product's `content_config`: applied in order to a copy, all or nothing.
 * The result keeps `content_items` flattened in course order; other keys of the config stay.
 *
 * `before_id: null` means the end of the given parent (for sections: of their language).
 */
import { z } from 'zod';
import { CONFIG_KEYS, pickConfig } from '@/lib/content-items';
import {
  addError, addIssues, courseId, courseLang, hasCourseLayout, itemRef, itemShape, itemTitle, lessonSchema,
  sectionTitle, sectionsSchema, validateCourse, type CourseErrors,
} from '@/lib/course/schema';
import type { ContentItem, CourseSection, ProductContentConfig } from '@/types';

const before_id = itemRef.nullable();
const config = z.record(z.string(), z.unknown());
const itemInput = z.strictObject({ id: courseId, ...itemShape, config });
const itemChanges = z.strictObject({ ...itemShape, config }).partial().refine(changes => Object.keys(changes).length > 0, 'empty_changes');

const operation = <N extends string, S extends z.ZodRawShape>(op: N, shape: S) => z.strictObject({ op: z.literal(op), ...shape });
const courseOperationSchema = z.discriminatedUnion('op', [
  operation('organize', { sections: sectionsSchema.min(1), item_titles: z.array(z.strictObject({ id: itemRef, title: itemTitle })) }),
  operation('add_section', { id: courseId, lang: courseLang, title: sectionTitle, before_id }),
  operation('rename_section', { id: courseId, title: sectionTitle }),
  operation('add_lesson', { section_id: courseId, before_id, lesson: lessonSchema, items: z.array(itemInput) }),
  operation('rename_lesson', { lang: courseLang, id: courseId, title: itemTitle }),
  operation('add_item', { lang: courseLang, lesson_id: courseId, before_id, item: itemInput }),
  operation('edit_item', { id: itemRef, changes: itemChanges }),
  operation('move_section', { id: courseId, before_id }),
  operation('move_lesson', { lang: courseLang, id: courseId, section_id: courseId, before_id }),
  operation('move_item', { id: itemRef, lang: courseLang, lesson_id: courseId, before_id }),
  operation('remove_item', { id: itemRef }),
  operation('remove_lesson', { lang: courseLang, id: courseId }),
  operation('remove_section', { id: courseId }),
  operation('flatten', {}),
]);
export const courseOperationsSchema = z.array(courseOperationSchema).min(1).max(100);
export type CourseOperation = z.infer<typeof courseOperationSchema>;

type Draft = ProductContentConfig & { sections?: CourseSection[]; content_items: ContentItem[] };
type Fail = (field: string, code: string) => never;
class Refused extends Error {
  constructor(readonly field: string, readonly code: string) { super(code); }
}
const fail: Fail = (field, code) => { throw new Refused(field, code); };

/** Puts `value` before the entry with `beforeId`, or at the end. */
function insert<T>(list: T[], value: T, beforeId: string | null, idOf: (entry: T) => string): void {
  const at = beforeId === null ? list.length : list.findIndex(entry => idOf(entry) === beforeId);
  if (at < 0) fail('before_id', 'unknown_before');
  list.splice(at, 0, value);
}
const byId = (entry: { id: string }) => entry.id;
const self = (id: string) => id;

function insertSection(sections: CourseSection[], section: CourseSection, beforeId: string | null): void {
  if (beforeId === null) {
    const last = sections.findLastIndex(other => other.lang === section.lang);
    sections.splice(last < 0 ? sections.length : last + 1, 0, section);
    return;
  }
  if (!sections.some(other => other.id === beforeId && other.lang === section.lang)) fail('before_id', 'unknown_before');
  insert(sections, section, beforeId, byId);
}

function findSection(draft: Draft, id: string, field = 'id'): CourseSection {
  return draft.sections!.find(section => section.id === id) ?? fail(field, 'unknown_section');
}
function findLesson(draft: Draft, lang: string, id: string, field = 'id') {
  for (const section of draft.sections!) {
    const index = section.lang === lang ? section.lessons.findIndex(lesson => lesson.id === id) : -1;
    if (index >= 0) return { section, index, lesson: section.lessons[index] };
  }
  return fail(field, 'unknown_lesson');
}
function findItem(draft: Draft, id: string, field = 'id'): ContentItem {
  return draft.content_items.find(item => item.id === id) ?? fail(field, 'unknown_item');
}
const allLessons = (draft: Draft) => draft.sections!.flatMap(section => section.lessons);
function detach(draft: Draft, id: string): void {
  for (const lesson of allLessons(draft)) lesson.item_ids = lesson.item_ids.filter(other => other !== id);
}

function newItem(draft: Draft, input: z.infer<typeof itemInput>, field: string): void {
  if (draft.content_items.some(item => item.id === input.id)) fail(`${field}.id`, 'duplicate_id');
  const unknown = Object.keys(input.config).find(key => !CONFIG_KEYS[input.type].includes(key));
  if (unknown) fail(`${field}.config.${unknown}`, 'unknown_key');
  draft.content_items.push({ ...input, order: 0 } as ContentItem);
}

function editItem(item: ContentItem, { config: patch = {}, ...changes }: z.infer<typeof itemChanges>): void {
  const type = changes.type ?? item.type;
  const stored = (item.config ?? {}) as Record<string, unknown>;
  const unknown = Object.keys(patch).find(key => !CONFIG_KEYS[type]?.includes(key) && !Object.hasOwn(stored, key));
  if (unknown) fail(`changes.config.${unknown}`, 'unknown_key');
  const merged = { ...(type === item.type ? stored : pickConfig(type, stored)), ...patch };
  Object.assign(item, changes, { config: Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== null)) });
  if (item.description === null) delete item.description;
}

function applyOne(draft: Draft, op: CourseOperation): void {
  if (op.op === 'organize') {
    if (draft.sections) fail('op', 'already_a_course');
    draft.sections = structuredClone(op.sections);
    op.item_titles.forEach(({ id, title }, i) => { findItem(draft, id, `item_titles.${i}.id`).title = title; });
    return;
  }
  if (!draft.sections) fail('op', 'not_a_course');
  const sections = draft.sections!;
  switch (op.op) {
    case 'add_section':
      if (sections.some(section => section.id === op.id)) fail('id', 'duplicate_id');
      return insertSection(sections, { id: op.id, lang: op.lang, title: op.title, lessons: [] }, op.before_id);
    case 'rename_section':
      findSection(draft, op.id).title = op.title;
      return;
    case 'add_lesson': {
      const section = findSection(draft, op.section_id, 'section_id');
      if (sections.some(s => s.lang === section.lang && s.lessons.some(l => l.id === op.lesson.id))) fail('lesson.id', 'duplicate_id');
      const added = new Set(op.items.map(byId));
      op.items.forEach((item, i) => newItem(draft, item, `items.${i}`));
      op.lesson.item_ids.forEach((id, i) => {
        findItem(draft, id, `lesson.item_ids.${i}`);
        // A listed material that already exists moves here.
        if (!added.has(id)) detach(draft, id);
      });
      return insert(section.lessons, structuredClone(op.lesson), op.before_id, byId);
    }
    case 'rename_lesson':
      findLesson(draft, op.lang, op.id).lesson.title = op.title;
      return;
    case 'add_item': {
      const { lesson } = findLesson(draft, op.lang, op.lesson_id, 'lesson_id');
      newItem(draft, op.item, 'item');
      return insert(lesson.item_ids, op.item.id, op.before_id, self);
    }
    case 'edit_item':
      return editItem(findItem(draft, op.id), op.changes);
    case 'move_section': {
      const section = findSection(draft, op.id);
      sections.splice(sections.indexOf(section), 1);
      return insertSection(sections, section, op.before_id);
    }
    case 'move_lesson': {
      const from = findLesson(draft, op.lang, op.id);
      const target = findSection(draft, op.section_id, 'section_id');
      if (target.lang !== op.lang) fail('section_id', 'unknown_section');
      from.section.lessons.splice(from.index, 1);
      return insert(target.lessons, from.lesson, op.before_id, byId);
    }
    case 'move_item': {
      findItem(draft, op.id);
      const { lesson } = findLesson(draft, op.lang, op.lesson_id, 'lesson_id');
      detach(draft, op.id);
      return insert(lesson.item_ids, op.id, op.before_id, self);
    }
    case 'remove_item':
      findItem(draft, op.id);
      detach(draft, op.id);
      draft.content_items = draft.content_items.filter(item => item.id !== op.id);
      return;
    case 'remove_lesson': {
      const { section, index, lesson } = findLesson(draft, op.lang, op.id);
      if (lesson.item_ids.length) fail('id', 'not_empty');
      section.lessons.splice(index, 1);
      return;
    }
    case 'remove_section': {
      const section = findSection(draft, op.id);
      if (section.lessons.length) fail('id', 'not_empty');
      if (sections.length === 1) fail('id', 'last_section');
      sections.splice(sections.indexOf(section), 1);
    }
  }
}

/** `content_items` in the order of sections, lessons and references, numbered from 1. */
function flattenItems(draft: Draft): ContentItem[] {
  const rest = new Map(draft.content_items.map(item => [item.id, item]));
  const ordered: ContentItem[] = [];
  for (const id of allLessons(draft).flatMap(lesson => lesson.item_ids)) {
    const item = rest.get(id);
    if (item) ordered.push(item);
    rest.delete(id);
  }
  return [...ordered, ...rest.values()].map((item, index) => ({ ...item, order: index + 1 }));
}

/** Flattens a validated course saved whole; a plain list is stored without the `sections` key. */
export function flattenCourse(config: unknown): unknown {
  if (!hasCourseLayout(config)) {
    const { sections, ...plain } = config as Draft;
    return Array.isArray(sections) ? plain : config;
  }
  const draft = config as Draft;
  return { ...draft, content_items: flattenItems(draft) };
}

export type CourseResult = { success: true; config: ProductContentConfig } | { success: false; errors: CourseErrors };

/**
 * `draft` is the editor's mode: the same operations on a course still being filled in, so neither the
 * operations nor the result are validated (`validateCourse` runs on save).
 */
export function applyCourseOps(contentConfig: unknown, ops: unknown, { draft: unfinished = false } = {}): CourseResult {
  const errors: CourseErrors = {};
  const refused = (path: PropertyKey[], code: string): CourseResult => {
    addError(errors, path, code);
    return { success: false, errors };
  };
  const parsed = unfinished ? { success: true as const, data: ops as CourseOperation[] } : courseOperationsSchema.safeParse(ops);
  if (!parsed.success) {
    addIssues(errors, parsed.error.issues, ['ops']);
    return { success: false, errors };
  }
  const flattening = parsed.data.findIndex(op => op.op === 'flatten');
  if (flattening >= 0 && parsed.data.length > 1) return refused(['ops', flattening, 'op'], 'not_alone');

  const draft = structuredClone(contentConfig ?? {}) as Draft;
  draft.content_items ??= [];
  if (!hasCourseLayout(draft)) delete draft.sections;
  else if (flattening < 0 && !unfinished) {
    // Operations need a readable layout; `flatten` is the way out of a broken one.
    const layout = sectionsSchema.safeParse(draft.sections);
    if (!layout.success) {
      addIssues(errors, layout.error.issues, ['sections']);
      return { success: false, errors };
    }
  }

  for (const [index, op] of parsed.data.entries()) {
    if (op.op === 'flatten') {
      if (!draft.sections) return refused(['ops', index, 'op'], 'not_a_course');
      if (unfinished || sectionsSchema.safeParse(draft.sections).success) draft.content_items = flattenItems(draft);
      delete draft.sections;
      return { success: true, config: draft };
    }
    try {
      applyOne(draft, op);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return refused(['ops', index, error.field], error.code);
    }
  }

  const invalid = unfinished ? {} : validateCourse(draft);
  if (Object.keys(invalid).length) return { success: false, errors: invalid };
  draft.content_items = flattenItems(draft);
  return { success: true, config: draft };
}
