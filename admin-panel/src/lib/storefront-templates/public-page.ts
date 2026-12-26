/** Published storefront orchestration; no identity in the presentation model. @see resolver.ts */
import 'server-only';
import { z } from 'zod';
import { defaultLocale } from '@/lib/locales';
import { getPublicBaseUrl } from '@/lib/utils/canonical-url';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkRateLimit } from '@/lib/rate-limiting';
import { readPublishedConfig } from '@/lib/storefront-templates/repository';
import { loadCatalogueGroups, loadCataloguePage, loadStorefrontBindings, resolveCategorySlugs } from '@/lib/storefront-templates/catalogue';
import { resolvePresentation, resolveSelection } from '@/lib/storefront-templates/resolver';
import { collectAuthorBindings } from '@/lib/storefront-templates/author-bindings';
import { catalogueRequestSchema } from '@/lib/storefront-templates/catalogue-section';
import { getLocalTemplateIds } from '@/lib/storefront-templates/template-license-snapshot';
import { getPublicLicenseTier } from '@/lib/license/public-snapshot';
import { templateRightsForTier } from '@/lib/storefront-templates/rights';
import { STOREFRONT_TEMPLATES } from '@/lib/storefront-templates/registry';
import { resolvePublicTheme } from '@/lib/storefront-templates/public-theme';
import type { Metadata } from 'next';
import type { PresentationModel } from '@/lib/storefront-templates/resolver';
import type { CatalogueProps } from '@/lib/storefront-templates/catalogue-section';
import type { ResolvedPublicTheme } from '@/lib/storefront-templates/public-theme';

export type StorefrontSearchParams = Record<string, string | string[] | undefined>;
const MAX_CATEGORY_FILTERS = 12;
const categorySlugSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
/** Hand-edited filter values must not take the shop down: anything unusable is dropped. */
function readFilter<T>(schema: z.ZodType<T>, value: unknown, fallback: T): T {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : fallback;
}
async function readCategoryIds(client: ReturnType<typeof createAdminClient>, value: StorefrontSearchParams[string]): Promise<string[]> {
  const values = [value ?? []].flat().slice(0, MAX_CATEGORY_FILTERS);
  const ids = values.filter(v => z.uuid().safeParse(v).success).map(v => v.toLowerCase());
  const slugs = values.filter(v => !z.uuid().safeParse(v).success && categorySlugSchema.safeParse(v).success);
  return [...new Set([...ids, ...await resolveCategorySlugs(client, slugs)])].slice(0, MAX_CATEGORY_FILTERS);
}
type PageResult = { success: true; model: PresentationModel; hasProducts: boolean; theme: ResolvedPublicTheme } | { success: false };

/** Rights are resolved outside the public presentation model on every render. */
export async function loadPublicStorefront(locale: 'en' | 'pl', params: StorefrontSearchParams): Promise<PageResult> {
  try {
    const client = createAdminClient();
    // Filtered views search the database uncached: 60 a minute per address, then the cached shop.
    if (['search', 'category', 'priceKind', 'format'].some(key => params[key]?.length) && !(await checkRateLimit('storefront_page', 60, 1))) {
      params = {};
    }
    const filters = {
      search: readFilter(catalogueRequestSchema.shape.search, params.search, ''),
      categoryIds: await readCategoryIds(client, params.category),
      priceKind: readFilter(catalogueRequestSchema.shape.priceKind, params.priceKind ?? null, null),
      format: readFilter(catalogueRequestSchema.shape.format, params.format ?? null, null),
    };
    const published = await readPublishedConfig(client);
    const rights = templateRightsForTier(getPublicLicenseTier(), getLocalTemplateIds());
    const selection = resolveSelection(published.success ? published.data : null, rights.availableTemplateIds);
    const theme = resolvePublicTheme(STOREFRONT_TEMPLATES[selection.templateId].tokens, published.success ? published.data.tokens : null, rights.canCustomizeTokens);
    const spec = selection.recipe.sections.find(s => s.type === 'catalogue/1');
    if (!spec || spec.type !== 'catalogue/1') return { success: false };
    const { heroProduct, closingProduct, starterProducts, taskCategories, comparisonProducts, featuredProducts } = selection.settings;
    const authorBindings = collectAuthorBindings(selection, locale);
    const query = { locale, ...filters, pageSize: spec.pageSize };
    const [pages, bound] = await Promise.all([
      loadCatalogueGroups(client, query, spec.variant),
      loadStorefrontBindings(client, { locale, heroProduct, closingProduct, starterProducts, taskCategories, comparisonProducts, featuredProducts, ...authorBindings, target: spec.id }),
    ]);
    if (!pages.success || !bound.success) return { success: false };
    const products = [bound.data.hero, bound.data.closing, ...bound.data.starters, ...bound.data.comparison, ...bound.data.featured, ...Object.values(bound.data.paths ?? {})].filter(p => p !== null);
    let hasProducts = Object.values(pages.data).some(page => page && page.products.length > 0) || products.length > 0;
    if (!hasProducts && (query.search || query.categoryIds.length || query.priceKind || query.format)) {
      const unfiltered = await loadCataloguePage(client, { locale, pageSize: 9 });
      if (!unfiltered.success) return { success: false };
      hasProducts = unfiltered.data.products.length > 0;
    }
    const catalogue: CatalogueProps = { id: spec.id, variant: spec.variant, groups: pages.data, filters: spec.filters, pageSize: spec.pageSize,
      density: selection.settings.density ?? 'comfortable', locale, categories: bound.data.categories,
      initialQuery: { search: query.search, categoryIds: query.categoryIds, priceKind: query.priceKind, format: query.format } };
    const model = resolvePresentation(selection, { locale, productsById: Object.fromEntries(products.map(p => [p.id, p])), pathProductsById: bound.data.paths ?? {}, mediaById: bound.data.mediaById ?? {},
      categoriesById: Object.fromEntries(bound.data.categories.map(c => [c.id, c])), catalogue });
    return { success: true, model, hasProducts, theme };
  } catch { return { success: false }; }
}

/** Canonical identity is independent of selection and catalogue filter query. */
export function storefrontMetadata(locale: 'en' | 'pl', surface: 'home' | 'store'): Metadata {
  const prefix = locale === defaultLocale ? '' : `/${locale}`;
  const path = surface === 'store' ? `${prefix}/store` : prefix || '/';
  return { alternates: { canonical: `${getPublicBaseUrl()}${path}` } };
}
