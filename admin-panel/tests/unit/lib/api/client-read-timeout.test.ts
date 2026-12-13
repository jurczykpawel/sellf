/**
 * A read that never answers ends with an error after READ_TIMEOUT_MS, so loading states
 * (e.g. the product editor waiting for its OTO offer) can offer a retry instead of hanging.
 * Writes are not cut off: the server may still apply them.
 * @see src/lib/api/client.ts
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError, isExpectedApiError, READ_TIMEOUT_MS } from '@/lib/api/client';

vi.mock('@/lib/supabase/client', () => ({ createClient: async () => ({ auth: { refreshSession: vi.fn() } }) }));

/** fetch that settles only when its signal aborts, as a stalled connection does. */
const stalledFetch = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
  init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', stalledFetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  stalledFetch.mockClear();
});

it('fails a stalled read with a TIMEOUT error that is reported as a failure', async () => {
  const read = api.getCustom('products/p1/oto').catch((err: unknown) => err);
  await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
  const err = await read;
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).code).toBe('TIMEOUT');
  expect(isExpectedApiError(err)).toBe(false);
});

it('keeps the caller abort as an expected cancellation', async () => {
  const controller = new AbortController();
  const read = api.getInternal('dashboard', {}, controller.signal).catch((err: unknown) => err);
  controller.abort();
  const err = await read;
  expect(isExpectedApiError(err)).toBe(true);
});

it('does not cut off writes', async () => {
  void api.update('products', 'p1', { name: 'x' }).catch(() => {});
  await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 2);
  expect(stalledFetch.mock.calls[0]?.[1]?.signal).toBeUndefined();
});
