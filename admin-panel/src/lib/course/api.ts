/**
 * Request and response shapes of /api/v1/products/{id}/course, and the course rules of an ordinary product save.
 *
 * @see ../../app/api/v1/products/[id]/course/route.ts
 */
import { z } from 'zod';
import { courseOperationsSchema } from '@/lib/course/apply';
import { hasCourseLayout, sectionsSchema } from '@/lib/course/schema';
import type { ContentItem, ProductContentConfig } from '@/types';

export const productVersion = z.iso.datetime({ offset: true })
  .describe('updated_at exactly as the last read returned it; the save is refused (409) when the product changed since');

export const courseWriteSchema = z.strictObject({
  expected_updated_at: productVersion,
  ops: courseOperationsSchema.describe('Applied in order, all or nothing. before_id: null means the end of the parent.'),
});

export const courseResponse = z.object({
  updated_at: z.string(),
  sections: sectionsSchema,
  items: z.array(z.object({ id: z.string().nullable(), title: z.string().nullable(), type: z.string().nullable(), is_active: z.boolean().nullable(), order: z.number().nullable() })),
});

export const courseSavedResponse = z.object({ updated_at: z.string(), sections: z.number().int(), lessons: z.number().int(), items: z.number().int() });

/** The layout and short materials, without their content. */
export function courseView({ updated_at, content_config }: { updated_at: string; content_config: unknown }) {
  const config = (content_config ?? {}) as ProductContentConfig;
  return {
    updated_at,
    sections: hasCourseLayout(config) ? config.sections : [],
    items: (config.content_items ?? []).map((item: Partial<ContentItem>) => ({
      id: item.id ?? null, title: item.title ?? null, type: item.type ?? null, is_active: item.is_active ?? null, order: item.order ?? null,
    })),
  };
}

export function courseCounts(config: ProductContentConfig) {
  const sections = config.sections ?? [];
  return { sections: sections.length, lessons: sections.reduce((sum, section) => sum + section.lessons.length, 0), items: config.content_items?.length ?? 0 };
}

/**
 * Rules of a partial save, checked on the merge of the request with the stored product: a course is
 * delivered only as content, and a new config without the `sections` key does not remove its layout; an
 * explicit `sections: []` does. A save without the current version is left to the database.
 */
export function courseSaveErrors(
  input: Record<string, unknown>,
  stored: { content_config: unknown; content_delivery_type: string | null; updated_at: string },
): Record<string, string[]> | null {
  if (input.content_config === undefined && input.content_delivery_type === undefined) return null;
  const type = input.content_delivery_type ?? stored.content_delivery_type;
  if (type !== 'content' && hasCourseLayout(input.content_config ?? stored.content_config)) {
    return { content_delivery_type: ['course_requires_content'] };
  }
  const config = input.content_config as { sections?: unknown } | undefined;
  const removesLayout = config !== undefined && !Array.isArray(config?.sections) && !hasCourseLayout(config) && hasCourseLayout(stored.content_config);
  return removesLayout && input.expected_updated_at === stored.updated_at ? { 'content_config.sections': ['required'] } : null;
}
