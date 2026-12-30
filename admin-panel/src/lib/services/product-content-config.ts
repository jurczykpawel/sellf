import type { createAdminClient } from '@/lib/supabase/admin';
import { hasCourseLayout, sectionsSchema } from '@/lib/course/schema';
import type { ContentItem, ProductContentConfig } from '@/types';

/**
 * The part of a product's content that may leave the server: active materials and, for a course,
 * the lessons and sections that still hold one. An unreadable layout sends no material at all.
 */
export function buyerContentConfig(stored: ProductContentConfig | null): ProductContentConfig | null {
  if (!stored) return null;
  const { sections, content_items: items, ...rest } = stored;
  const list: ContentItem[] = Array.isArray(items) ? items : [];
  const active = list.filter(item => item?.is_active);
  const content = items === undefined ? rest : { ...rest, content_items: active };
  if (!hasCourseLayout(stored)) return content;

  const layout = sectionsSchema.safeParse(sections);
  const stores = new Set(list.map(item => item?.id));
  if (!layout.success || layout.data.some(section => section.lessons.some(lesson => lesson.item_ids.some(id => !stores.has(id))))) {
    return { ...rest, course_error: true };
  }
  const shown = new Set(active.map(item => item.id));
  return {
    ...content,
    sections: layout.data
      .map(section => ({
        ...section,
        lessons: section.lessons
          .map(lesson => ({ ...lesson, item_ids: lesson.item_ids.filter(id => shown.has(id)) }))
          .filter(lesson => lesson.item_ids.length > 0),
      }))
      .filter(section => section.lessons.length > 0),
  };
}

/**
 * Load a product's delivered content, as a buyer receives it. `content_config` is readable by the
 * service role only, so callers MUST confirm the requester's access (or admin
 * preview) before calling this.
 */
export async function loadProductContentConfig(
  adminClient: ReturnType<typeof createAdminClient>,
  productId: string,
): Promise<ProductContentConfig | null> {
  const { data, error } = await adminClient
    .from('products')
    .select('content_config')
    .eq('id', productId)
    .maybeSingle();

  if (error) {
    console.error('[product-content-config] Failed to load content config:', error);
    return null;
  }
  return buyerContentConfig((data?.content_config ?? null) as ProductContentConfig | null);
}
