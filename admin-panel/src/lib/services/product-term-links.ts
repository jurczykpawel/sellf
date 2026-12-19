/**
 * Categories and tags named in a product write must exist before anything is saved, so an unknown
 * id is answered 400 with the field it belongs to instead of a partial write.
 *
 * @see ../../app/api/v1/products/route.ts (POST) @see ../../app/api/v1/products/[id]/route.ts (PATCH)
 */

import { ApiValidationError } from '@/lib/api/errors';
import type { SupabaseClient } from '@supabase/supabase-js';

const TERMS = [
  { field: 'categories', table: 'categories', label: 'category' },
  { field: 'tags', table: 'tags', label: 'tag' },
] as const;

/** Throws ApiValidationError keyed by `categories` / `tags` listing every id that does not exist. */
export async function assertProductTermsExist(
  supabase: SupabaseClient,
  relations: { categories?: string[]; tags?: string[] },
): Promise<void> {
  const errors: Record<string, string[]> = {};
  for (const { field, table, label } of TERMS) {
    const ids = [...new Set(relations[field] ?? [])];
    if (ids.length === 0) continue;
    const { data, error } = await supabase.from(table).select('id').in('id', ids);
    if (error) throw new Error(`Failed to read ${table}: ${error.message}`);
    const found = new Set((data ?? []).map((row: { id: string }) => row.id));
    const unknown = ids.filter((id) => !found.has(id));
    if (unknown.length > 0) errors[field] = unknown.map((id) => `Unknown ${label}: ${id}`);
  }
  if (Object.keys(errors).length > 0) throw new ApiValidationError('Validation failed', errors);
}
