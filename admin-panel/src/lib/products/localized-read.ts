import 'server-only';
/**
 * Service-role read of `content_config.localized` for products the caller has already been shown to see.
 * `content_config` is not readable by buyers, so only the three public text fields leave this module.
 * @see lib/actions/product-localization.ts
 */
import { applyLocalized, localizedFromConfig } from '@/lib/products/localized-metadata';
import type { LocalizedProductText } from '@/lib/products/localized-metadata';
import { createAdminClient } from '@/lib/supabase/admin';
import type { SupabaseClient } from '@supabase/supabase-js';

/** `visibleIds` must come from a product read under the caller's session (row level security). */
export async function readProductLocalizations(visibleIds: string[], locale: string): Promise<Record<string, LocalizedProductText>> {
  if (visibleIds.length === 0) return {};
  // A translation that cannot be read leaves the base text; the page itself must not fail on it.
  let data;
  try {
    ({ data } = await createAdminClient().from('products').select('id,content_config').in('id', visibleIds));
  } catch {
    return {};
  }
  if (!data) return {};
  const result: Record<string, LocalizedProductText> = {};
  for (const row of data) {
    const localized = localizedFromConfig(row.content_config, locale);
    if (Object.keys(localized).length > 0) result[row.id] = localized;
  }
  return result;
}

/** One product in the buyer's language; `canonical_name` stays for records and analytics. */
export async function localizeProduct<T extends { id: string; name: string; description: string }>(product: T, locale: string): Promise<T & { canonical_name: string; imageAlt?: string }> {
  const localized = (await readProductLocalizations([product.id], locale))[product.id];
  return { ...applyLocalized(product, localized), canonical_name: product.name };
}

/** The name a mail uses. A read that fails keeps the given name: the mail matters more. */
export async function localizedProductName(db: SupabaseClient, slug: string, locale: string, fallback: string): Promise<string> {
  try {
    const { data } = await db.from('products').select('content_config').eq('slug', slug).maybeSingle();
    return localizedFromConfig(data?.content_config, locale).name ?? fallback;
  } catch {
    return fallback;
  }
}
