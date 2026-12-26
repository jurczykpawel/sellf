/** A checkout or refund request authorised by the session cookie is taken only from the shop's own pages. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const ORIGIN = 'https://shop.example.com';
const reached = vi.hoisted(() => vi.fn());
const limit = vi.hoisted(() => ({ allowed: false }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => limit.allowed }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => {
  reached();
  return { auth: { getUser: async () => ({ data: { user: { id: 'buyer' } }, error: null }) } };
} }));

beforeEach(() => { vi.stubEnv('SITE_URL', ORIGIN); reached.mockReset(); limit.allowed = false; });

const post = (path: string, headers: Record<string, string>) =>
  new NextRequest(`${ORIGIN}${path}`, { method: 'POST', headers, body: '{}' });
const json = { 'content-type': 'application/json' };
const own = { ...json, origin: ORIGIN, 'sec-fetch-site': 'same-origin' };
const sister = { origin: 'https://blog.example.com', 'sec-fetch-site': 'same-site' };
const mixedType = 'text/plain; application/json';

const routes = [
  ['/api/create-payment-intent', () => import('@/app/api/create-payment-intent/route')],
  ['/api/refund-requests', () => import('@/app/api/refund-requests/route')],
] as const;

describe.each(routes)('%s', (path, load) => {
  const status = async (headers: Record<string, string>) => (await (await load()).POST(post(path, headers))).status;

  it('refuses a sister subdomain before it looks at the session', async () => {
    expect(await status({ ...sister, 'content-type': mixedType })).toBe(403);
    expect(await status({ ...sister, ...json })).toBe(403);
    expect(await status({ ...own, 'content-type': mixedType })).toBe(403);
    expect(reached).not.toHaveBeenCalled();
  });
  it('takes the request of the shop page, also inside a frame and on the www address', async () => {
    for (const headers of [own, { ...own, 'sec-fetch-dest': 'empty' }, { ...own, origin: 'https://www.shop.example.com' }, json]) {
      // The stubbed limiter answers for every request that got past the guard.
      expect(await status(headers)).not.toBe(403);
    }
    expect(reached).toHaveBeenCalledTimes(4);
  });
});

describe.each([
  ['/api/consent', () => import('@/app/api/consent/route')],
  ['/api/coupons/verify', () => import('@/app/api/coupons/verify/route')],
  ['/api/coupons/auto-apply', () => import('@/app/api/coupons/auto-apply/route')],
  ['/api/orders/bank-transfer', () => import('@/app/api/orders/bank-transfer/route')],
] as const)('%s', (path, load) => {
  it('takes application/json as the media type only', async () => {
    limit.allowed = path === '/api/consent';
    const res = await (await load()).POST(post(path, { 'content-type': mixedType, origin: ORIGIN }));
    expect(res.status).toBe(415);
  });
});
