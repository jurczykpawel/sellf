/** Filtered storefront views: 60 a minute per address. @see storefront-templates/public-page.ts */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '@/lib/storefront-templates/fixtures';
import { loadPublicStorefront } from '@/lib/storefront-templates/public-page';
import { awayFromMinuteEnd, forgetUsage, newVisitor, visitor } from './visitor';
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': visitor.ip }) }));
const mocks = vi.hoisted(() => ({ client: vi.fn(), config: vi.fn(), groups: vi.fn(), bindings: vi.fn(), page: vi.fn(), slugs: vi.fn(), tier: vi.fn(), keys: vi.fn() }));
vi.mock('@/components/storefront/PublicStorefrontPage', () => ({ default: () => null }));
vi.mock('@/lib/storefront-templates/template-license-snapshot', () => ({ getLocalTemplateIds: mocks.keys }));
vi.mock('@/lib/license/public-snapshot', () => ({ getPublicLicenseTier: mocks.tier }));
vi.mock('@/lib/supabase/admin', async original => ({ ...await original<typeof import('@/lib/supabase/admin')>(), createAdminClient: mocks.client }));
vi.mock('@/lib/storefront-templates/repository', () => ({ readPublishedConfig: mocks.config }));
vi.mock('@/lib/storefront-templates/catalogue', () => ({ loadCatalogueGroups: mocks.groups, loadStorefrontBindings: mocks.bindings, loadCataloguePage: mocks.page, resolveCategorySlugs: mocks.slugs }));
vi.mock('@/components/storefront/sections/HeroProduct.module.css', () => ({ default: {} }));
beforeEach(() => {
  newVisitor(); vi.clearAllMocks(); mocks.keys.mockReturnValue([]); mocks.tier.mockReturnValue('pro'); mocks.client.mockReturnValue({});
  mocks.config.mockResolvedValue({ success: true, data: DEFAULT_CONFIG });
  mocks.groups.mockImplementation(async (_client, _query, variant) => ({ success: true, data: Object.fromEntries((variant === 'default-groups' ? ['featured', 'free', 'paid'] : ['all']).map(g => [g, { products: [], nextCursor: null }])) }));
  mocks.bindings.mockResolvedValue({ success: true, data: { hero: null, closing: null, starters: [], comparison: [], featured: [], categories: [] } });
  mocks.page.mockResolvedValue({ success: true, data: { products: [], nextCursor: null } });
  mocks.slugs.mockResolvedValue([]);
});
afterEach(() => forgetUsage());
const lastQuery = () => mocks.groups.mock.calls.at(-1)![1] as { search: string; priceKind: string | null };

describe('storefront search', () => {
  it('searches as typed for a visitor who changes filters', async () => {
    for (const search of ['kurs', 'ebook', 'n8n']) {
      expect(await loadPublicStorefront('en', { search, priceKind: 'free' })).toMatchObject({ success: true });
      expect(lastQuery()).toMatchObject({ search, priceKind: 'free' });
    }
  });

  it('shows the unfiltered shop from the 61st filtered view in a minute, without searching', async () => {
    await awayFromMinuteEnd(30);
    for (let i = 0; i < 60; i++) await loadPublicStorefront('en', { search: `w${i}` });
    mocks.slugs.mockClear();
    expect(await loadPublicStorefront('en', { search: 'random', category: 'x', priceKind: 'free' })).toMatchObject({ success: true });
    expect(lastQuery()).toMatchObject({ search: '', categoryIds: [], priceKind: null });
    expect(mocks.slugs).toHaveBeenCalledWith({}, []);
  }, 120_000);

  it('takes no slot without filters', async () => {
    await awayFromMinuteEnd(30);
    for (let i = 0; i < 70; i++) await loadPublicStorefront('en', { utm_source: 'mail' });
    await loadPublicStorefront('en', { search: 'kurs' });
    expect(lastQuery().search).toBe('kurs');
  }, 120_000);
});
