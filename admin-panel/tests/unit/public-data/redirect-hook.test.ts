// @vitest-environment happy-dom
/** After access is granted the checkout asks the server where to send the buyer. */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/types';
import { useCheckoutRedirect } from '@/hooks/useCheckoutRedirect';

const state = vi.hoisted(() => ({ push: vi.fn(), query: new URLSearchParams() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push }), useSearchParams: () => state.query }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

async function go(isFunnelTest = false) {
  const { result } = renderHook(() => useCheckoutRedirect({ product: { slug: 'course' } as Product, bumpSelected: false, isFunnelTest, funnelTestOtoSlug: null }));
  await act(async () => { await result.current.handleRedirectToProduct(); });
  return state.push.mock.calls[0]?.[0];
}
const answer = (body: unknown, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => body })));

beforeEach(() => { state.push.mockClear(); state.query = new URLSearchParams(); });
afterEach(() => vi.unstubAllGlobals());

describe('checkout redirect', () => {
  it('follows the address the access check returns', async () => {
    answer({ hasAccess: true, redirectUrl: '/thanks' });
    expect(await go()).toBe('/thanks');
    expect(fetch).toHaveBeenCalledWith('/api/public/products/course/access', expect.anything());
  });
  it('follows it in a funnel test', async () => {
    answer({ hasAccess: false, redirectUrl: '/thanks' });
    expect(await go(true)).toBe('/thanks');
  });
  it('keeps ?success_url first', async () => {
    answer({ hasAccess: true, redirectUrl: '/thanks' });
    state.query = new URLSearchParams({ success_url: '/override' });
    expect(await go()).toBe('/override');
  });
  it.each([
    ['refuses', () => answer({ error: 'Too many requests' }, false)],
    ['fails', () => vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }))],
    ['returns an unsafe address', () => answer({ redirectUrl: 'https://elsewhere.example/x' })],
  ])('goes to the product page when the check %s', async (_name, arrange) => {
    arrange();
    expect(await go()).toContain('course');
  });
});
