/** Draft for the "Duplicate" action. @see @/components/ProductsPageContent */
import type { Product } from '@/types';

function withoutId<T extends { id?: string }>(value: T): T {
  const copy = { ...value };
  delete copy.id;
  return copy;
}

/** A duplicate draft: a new product that still reads its bundle components and OTO offer from the original. */
export type ProductDraft = Product & { duplicatedFrom?: string };

/** Id the form reads stored relations from: the product itself, or the original of a duplicate. */
export function storedSourceId(product: ProductDraft | null | undefined): string | undefined {
  return product?.id || product?.duplicatedFrom || undefined;
}

const SLUG_MAX = 80;
const COPY_SUFFIX = '-kopia';

/** A stored address in the form `validateSlug` accepts: lowercase, `_` and other separators as single hyphens. */
export function normalizeSlugBase(slug: string): string {
  return slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The address a duplicate starts with: `<slug>-kopia`, then `-2`, `-3`… while another product holds it. */
export function duplicateSlug(sourceSlug: string, taken: ReadonlySet<string> = new Set(), copySuffix: string = COPY_SUFFIX): string {
  const base = normalizeSlugBase(sourceSlug) || 'produkt';
  const clip = (suffix: string) => `${base.slice(0, SLUG_MAX - suffix.length).replace(/-+$/, '')}${suffix}`;
  const first = clip(copySuffix);
  if (!taken.has(first)) return first;
  for (let n = 2; ; n++) {
    const candidate = clip(`${copySuffix}-${n}`);
    if (!taken.has(candidate)) return candidate;
  }
}

/** Copy of a product without its identity; event sessions and tiers keep their data but not their ids. */
export function duplicateProductDraft(product: Product, namePrefix: string, takenSlugs: ReadonlySet<string> = new Set(), copySuffix?: string): ProductDraft {
  return {
    ...product,
    name: `${namePrefix}${product.name}`,
    id: '' as Product['id'],
    duplicatedFrom: product.id,
    slug: duplicateSlug(product.slug, takenSlugs, copySuffix),
    created_at: '' as Product['created_at'],
    updated_at: '' as Product['updated_at'],
    // The copy is a new product: it starts outside the archive.
    archived_at: null,
    sessions: product.sessions?.map(session => ({ ...withoutId(session), tiers: session.tiers.map(withoutId) })),
  };
}
