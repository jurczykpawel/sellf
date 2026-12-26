/** A lookup that finds nothing leaves no cache entry behind. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { boundedPublicRead } from '@/lib/public-cache';

const state = vi.hoisted(() => ({ entries: new Map<string, unknown>(), broken: false }));
vi.mock('next/cache', () => ({ unstable_cache: (fn: () => Promise<unknown>, key: string[]) => async () => {
  if (state.broken) throw new Error('cache unavailable');
  const id = key.join(':');
  if (!state.entries.has(id)) state.entries.set(id, await fn());
  return state.entries.get(id);
} }));
beforeEach(() => { state.entries.clear(); state.broken = false; });

describe('public reads of a missing value', () => {
  it('stores nothing and reads once per request', async () => {
    const read = vi.fn(async () => null);
    for (let i = 0; i < 100; i++) expect(await boundedPublicRead(['product-by-slug', `x${i}`], [], read)).toBeNull();
    expect(state.entries.size).toBe(0);
    expect(read).toHaveBeenCalledTimes(100);
  });
  it('shows a product published right after a miss', async () => {
    let value: string | null = null;
    const read = async () => value;
    expect(await boundedPublicRead(['slug'], [], read)).toBeNull();
    value = 'product';
    expect(await boundedPublicRead(['slug'], [], read)).toBe('product');
  });
  it('reads the database directly when the cache fails', async () => {
    state.broken = true;
    expect(await boundedPublicRead(['slug'], [], async () => 'product')).toBe('product');
  });
});
