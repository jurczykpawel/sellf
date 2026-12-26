/** Only successful answers of the self-cached routes are cacheable. @see next.config.ts */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';

const limit = vi.hoisted(() => ({ allowed: true }));
const rpc = vi.hoisted(() => vi.fn(async () => ({ data: [] as unknown[], error: null as null | object })));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => limit.allowed }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }));
import nextConfig from '../../../next.config';
import { GET as jwks } from '@/app/api/licenses/jwks/route';
import { GET as openapi } from '@/app/api/v1/openapi.json/route';
import { GET as gate } from '@/app/api/loginwall/gate.js/route';
import { GET as login } from '@/app/api/loginwall/login.js/route';

const PUBLIC = 'public, max-age=300, s-maxage=300';
const uuid = '11111111-1111-4111-8111-111111111111';
const routes = [
  ['/api/licenses/jwks', jwks, `?seller=${uuid}`],
  ['/api/v1/openapi.json', openapi, ''],
  ['/api/loginwall/gate.js', gate, '?products=kurs'],
  ['/api/loginwall/login.js', login, `?id=${uuid}`],
] as const;
const get = (route: (typeof routes)[number][1], url: string, headers?: Record<string, string>) =>
  route(new NextRequest(`http://shop.example${url}`, { headers }));

/** Header rules apply in order; a later match wins per key. */
async function configured(path: string) {
  const result = new Map<string, string>();
  for (const rule of await nextConfig.headers!()) {
    if (rule.has || !getPathMatch(rule.source, { strict: true })(path)) continue;
    for (const { key, value } of rule.headers) result.set(key, value);
  }
  return result;
}

beforeEach(() => { limit.allowed = true; process.env.SITE_URL = 'http://shop.example'; });

describe('cache headers of the self-cached routes', () => {
  it.each(routes)('%s: the config sets no Cache-Control and keeps the security headers', async path => {
    const headers = await configured(path);
    expect(headers.has('Cache-Control')).toBe(false);
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('keeps no-store for the rest of the API', async () => {
    for (const path of ['/api/runtime-config', '/api/licenses/revoked', '/api/loginwall/verify', '/api/licenses/jwks/x', '/api/v1/products']) {
      expect([path, (await configured(path)).get('Cache-Control')]).toEqual([path, expect.stringContaining('no-store')]);
    }
  });

  it.each(routes)('%s: 200 is public', async (path, route, query) => {
    const res = await get(route, path + query);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(PUBLIC);
  });

  it.each(routes)('%s: 429 is no-store', async (path, route, query) => {
    limit.allowed = false;
    const res = await get(route, path + query);
    expect(res.status).toBe(429);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('marks 400 and 500 as no-store and 304 as public', async () => {
    for (const [path, route] of routes.filter(r => r[0] !== '/api/v1/openapi.json')) {
      const bad = await get(route, path);
      expect([bad.status, bad.headers.get('cache-control')]).toEqual([400, 'no-store']);
    }
    rpc.mockResolvedValueOnce({ data: [], error: { message: 'x' } });
    const failed = await get(jwks, `/api/licenses/jwks?seller=${uuid}`);
    expect([failed.status, failed.headers.get('cache-control')]).toEqual([500, 'no-store']);
    const etag = (await get(openapi, '/api/v1/openapi.json')).headers.get('etag')!;
    const same = await get(openapi, '/api/v1/openapi.json', { 'if-none-match': etag });
    expect([same.status, same.headers.get('cache-control')]).toEqual([304, PUBLIC]);
  });
});
