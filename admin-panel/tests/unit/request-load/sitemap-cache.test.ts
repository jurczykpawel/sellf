/** The sitemap index reads the catalogue once a minute, ids only. @see lib/seo/sitemap.ts */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: { select: vi.fn(), eq: vi.fn(), or: vi.fn(), gt: vi.fn(), order: vi.fn(), limit: vi.fn() }, cache: new Map<string, unknown>(), tags: [] as string[][] }));
vi.mock('@/lib/supabase/server', () => ({ createPublicClient: () => ({ from: () => h.query }) }));
vi.mock('next/cache', () => ({ unstable_cache: (read: () => Promise<unknown>, key: string[], options: { tags: string[] }) => async () => {
  h.tags.push(options.tags);
  if (!h.cache.has(key.join())) h.cache.set(key.join(), await read());
  return h.cache.get(key.join());
} }));
import { renderSitemapIndex } from '@/lib/seo/sitemap';

beforeEach(() => {
  h.cache.clear(); h.tags.length = 0; vi.useRealTimers();
  for (const fn of Object.values(h.query)) fn.mockReset().mockReturnValue(h.query);
  h.query.limit.mockResolvedValue({ data: [{ id: 'a' }], error: null });
  process.env.SITE_URL = 'https://shop.example';
});

describe('sitemap index', () => {
  it('reads the catalogue once for 100 requests and selects only ids', async () => {
    for (let i = 0; i < 100; i++) expect(await renderSitemapIndex()).toContain('/sitemaps/00000000-0000-0000-0000-000000000000.xml');
    expect(h.query.limit).toHaveBeenCalledTimes(1);
    expect(h.query.select).toHaveBeenCalledWith('id');
    expect(h.tags[0]).toEqual(['storefront-products']);
  });

  it('reads again after a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await renderSitemapIndex();
    vi.setSystemTime(Date.now() + 61_000);
    await renderSitemapIndex();
    expect(h.query.limit).toHaveBeenCalledTimes(2);
  });

  it('fails on a database error instead of publishing an empty map', async () => {
    h.query.limit.mockResolvedValue({ data: null, error: { message: 'down' } });
    await expect(renderSitemapIndex()).rejects.toThrow('Could not load sitemap products');
  });
});
