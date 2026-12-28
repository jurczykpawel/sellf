import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import * as checkout from '@/app/api/embed/checkout-session/route';
import * as free from '@/app/api/embed/free-access/route';
import * as captcha from '@/app/api/captcha/challenge/route';
import { GET as sitemap } from '@/app/sitemaps/[cursor]/route';

const { client, limit } = vi.hoisted(() => ({ client: vi.fn(), limit: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: client }));
vi.mock('@/lib/supabase/server', () => ({ createPublicClient: client }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: limit }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.each([
  ['checkout', 'POST', checkout.POST, 'embed_request'],
  ['checkout', 'OPTIONS', checkout.OPTIONS, 'embed_request'],
  ['free', 'POST', free.POST, 'embed_request'],
  ['free', 'OPTIONS', free.OPTIONS, 'embed_request'],
  ['captcha', 'GET', captcha.GET, 'captcha_request'],
  ['captcha', 'OPTIONS', captcha.OPTIONS, 'captcha_request'],
  ['sitemap', 'GET', (request: NextRequest) => sitemap(request, {
    params: Promise.resolve({ cursor: request.nextUrl.pathname.slice(1) }),
  }), 'sitemap_request'],
] as const)('%s %s rejects excess traffic before database access', async (_, method, handle, action) => {
  vi.stubEnv('ALTCHA_HMAC_KEY', randomUUID());
  limit.mockImplementation(async key => key !== action);
  const url = new URL(`http://localhost/${randomUUID()}.xml`);
  if (method !== 'POST') url.searchParams.set('productSlug', randomUUID());
  const response = await handle(new NextRequest(url, {
    method, headers: { Origin: 'https://seller.example' }, body: method === 'POST' ? '{}' : undefined,
  }));
  expect(client).not.toHaveBeenCalled();
  expect(limit.mock.calls).toEqual([[action, 120, 1]]);
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('60');
});
