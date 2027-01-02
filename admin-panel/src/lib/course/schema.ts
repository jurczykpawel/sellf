/**
 * Course layout over product materials: `sections[] → lessons[] → item_ids[]` next to `content_items`.
 * One validator for the API, ordinary product saves and the editor. Error keys are field paths, values are codes.
 *
 * @see lib/course/apply.ts
 */
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { z } from 'zod';
import { BUTTON_LABEL_MAX_LENGTH, CONTENT_URL_KEY, MARKDOWN_MAX_LENGTH, foreignConfigKeys, isCourseUrl, isUrlContentType } from '@/lib/content-items';
import { isPlayerstackPlatform } from '@/lib/playerstack';
import { isTrustedDownloadUrl } from '@/lib/trustedDownloadProviders';
import { parseVideoUrl } from '@/lib/videoUtils';
import type { ContentItem, CourseSection } from '@/types';

export type CourseErrors = Record<string, string[]>;

export const COURSE_LIMITS = { sections: 50, lessons: 300, items: 500, lessonItems: 30, bytes: 768 * 1024 };
const COURSE_ITEM_TYPES = ['video_embed', 'markdown_text', 'external_link', 'download_link'] as const;

const name = (max: number) => z.string().refine(value => value.trim().length > 0 && value.trim().length <= max, 'title_length');
/** Identifier of a section, a lesson or a new material. */
export const courseId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/, 'invalid_id');
/** Reference to a material; materials saved before courses keep their identifiers. */
export const itemRef = z.string().min(1, 'invalid_id').max(200, 'invalid_id');
export const courseLang = z.enum(['pl', 'en']);
export const sectionTitle = name(100);
export const itemTitle = name(200);

export const lessonSchema = z.strictObject({ id: courseId, title: itemTitle, item_ids: z.array(itemRef) });
export const sectionsSchema = z.array(z.strictObject({ id: courseId, lang: courseLang, title: sectionTitle, lessons: z.array(lessonSchema) }))
  .max(COURSE_LIMITS.sections, 'too_many');

const text = (max: number) => z.string().max(max, 'too_long').nullish();
const flag = z.boolean().nullish();
/** Known `config` fields; which of them a type may carry is CONFIG_KEYS. Unknown keys of older clients stay. */
const configSchema = z.looseObject({
  embed_url: z.unknown().optional(), download_url: z.unknown().optional(), url: z.unknown().optional(), markdown: z.unknown().optional(),
  autoplay: flag, loop: flag, muted: flag, controls: flag, saved_position: flag,
  button_label: text(BUTTON_LABEL_MAX_LENGTH), file_name: text(255), file_size: text(32), duration: text(32),
  thumbnail_url: z.string().refine(value => value === '' || isCourseUrl(value), 'invalid_url').nullish(),
  access_level: z.enum(['', 'basic', 'premium', 'vip']).nullish(),
});

export const itemShape = {
  type: z.enum(COURSE_ITEM_TYPES),
  title: itemTitle,
  description: text(2000),
  is_active: z.boolean(),
  config: configSchema,
};
const storedItem = z.object({ id: itemRef, ...itemShape });

const URL_CHECKS = {
  video_embed: (value: string) => {
    const video = parseVideoUrl(value);
    return video.isValid && isPlayerstackPlatform(video.platform);
  },
  download_link: (value: string) => isTrustedDownloadUrl(value),
  external_link: () => true,
};

/** Images need a description and a course address; links stay as in any product (the renderer sanitizes them). */
function markdownErrors(markdown: string): string[] {
  const parser = unified().use(remarkParse).use(remarkGfm);
  type Node = { type: string; url?: string; alt?: string | null; identifier?: string; children?: Node[] };
  const definitions = new Map<string, string>();
  const nodes: Node[] = [parser.parse(markdown) as Node];
  // Breadth-first: the list grows while it is read.
  for (const node of nodes) {
    nodes.push(...node.children ?? []);
    if (node.type === 'definition' && !definitions.has(node.identifier!)) definitions.set(node.identifier!, node.url!);
  }
  const invalid = nodes.some(node => {
    if (node.type !== 'image' && node.type !== 'imageReference') return false;
    const alt = node.alt?.trim() ?? '';
    return !alt || alt.length > 300 || !isCourseUrl(node.url ?? definitions.get(node.identifier!) ?? '');
  });
  return invalid ? ['invalid_image'] : [];
}

export function addError(errors: CourseErrors, path: PropertyKey[], code: string): void {
  (errors[path.join('.')] ??= []).push(code);
}

export function addIssues(errors: CourseErrors, issues: z.core.$ZodIssue[], prefix: PropertyKey[] = []): void {
  for (const issue of issues) {
    const path = [...prefix, ...issue.path];
    if (issue.code === 'custom' || issue.code === 'invalid_format') addError(errors, path, issue.message);
    else if (issue.code === 'unrecognized_keys') addError(errors, path, 'unknown_key');
    else if (issue.code === 'too_big' || issue.code === 'too_small') addError(errors, path, issue.message.includes(' ') ? issue.code : issue.message);
    else addError(errors, path, issue.code);
  }
}

function checkItem(item: unknown, path: PropertyKey[], errors: CourseErrors): void {
  const parsed = storedItem.safeParse(item);
  if (!parsed.success) return addIssues(errors, parsed.error.issues, path);
  const { type, config } = parsed.data;
  for (const key of foreignConfigKeys(type, config)) addError(errors, [...path, 'config', key], 'unknown_key');
  if (isUrlContentType(type)) {
    const key = CONTENT_URL_KEY[type];
    const value = config[key];
    if (typeof value !== 'string' || !isCourseUrl(value) || !URL_CHECKS[type](value)) addError(errors, [...path, 'config', key], 'invalid_url');
  } else {
    const { markdown } = config;
    const valid = typeof markdown === 'string' && markdown.trim() !== '' && markdown.length <= MARKDOWN_MAX_LENGTH;
    for (const code of valid ? markdownErrors(markdown) : ['invalid_markdown']) addError(errors, [...path, 'config', 'markdown'], code);
  }
}

/** Whether the config asks for the course rules; `[]` keeps the plain list. */
export function hasCourseLayout(config: unknown): boolean {
  const sections = (config as { sections?: unknown } | null | undefined)?.sections;
  return sections != null && !(Array.isArray(sections) && sections.length === 0);
}

export function validateCourse(config: object): CourseErrors {
  const errors: CourseErrors = {};
  const { sections, content_items: items = [] } = config as { sections?: unknown; content_items?: unknown };
  if (new TextEncoder().encode(JSON.stringify(config)).length > COURSE_LIMITS.bytes) addError(errors, [], 'too_large');
  const parsed = sectionsSchema.safeParse(sections);
  if (!parsed.success) addIssues(errors, parsed.error.issues, ['sections']);
  if (!Array.isArray(items) || items.length > COURSE_LIMITS.items) {
    addError(errors, ['content_items'], Array.isArray(items) ? 'too_many' : 'invalid_type');
    return errors;
  }
  items.forEach((item, index) => checkItem(item, ['content_items', index], errors));
  if (!parsed.success) return errors;

  const unassigned = new Map<unknown, number>();
  (items as Partial<ContentItem>[]).forEach((item, index) => {
    if (unassigned.has(item?.id)) addError(errors, ['content_items', index, 'id'], 'duplicate_id');
    else unassigned.set(item?.id, index);
  });
  const known = new Set(unassigned.keys());
  const seen = new Set<string>();
  const unique = (key: string, path: PropertyKey[]) => {
    if (seen.has(key)) addError(errors, path, 'duplicate_id');
    seen.add(key);
  };
  let lessons = 0;
  (parsed.data as CourseSection[]).forEach((section, s) => {
    unique(section.id, ['sections', s, 'id']);
    lessons += section.lessons.length;
    section.lessons.forEach((lesson, l) => {
      const path = ['sections', s, 'lessons', l];
      // The same lesson id in the other language is its translation.
      unique(`${section.lang} ${lesson.id}`, [...path, 'id']);
      if (lesson.item_ids.length < 1 || lesson.item_ids.length > COURSE_LIMITS.lessonItems) addError(errors, [...path, 'item_ids'], 'lesson_items_count');
      lesson.item_ids.forEach((id, i) => {
        if (!known.has(id)) addError(errors, [...path, 'item_ids', i], 'unknown_item');
        else if (!unassigned.delete(id)) addError(errors, [...path, 'item_ids', i], 'duplicate_reference');
      });
    });
  });
  if (lessons > COURSE_LIMITS.lessons) addError(errors, ['sections'], 'too_many_lessons');
  for (const index of unassigned.values()) addError(errors, ['content_items', index], 'unassigned_item');
  return errors;
}
