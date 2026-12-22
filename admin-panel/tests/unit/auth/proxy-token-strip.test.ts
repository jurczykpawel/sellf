/** A one-time sign-in token never reaches a page: only /auth/callback may receive it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';

const get = (path: string) => proxy(new NextRequest(`http://localhost${path}`));

describe('token_hash outside the sign-in callback', () => {
  beforeEach(() => { vi.stubEnv('SITE_URL', 'http://localhost'); });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['/p/course?x=1&token_hash=abc&type=magiclink', '/p/course?x=1'],
    ['/pl/p/course?token_hash=abc&type=magiclink', '/pl/p/course'],
    ['/?token_hash=abc&token_hash=def&utm_source=mail', '/?utm_source=mail'],
    ['/en/auth/callbacks?token_hash=abc', '/en/auth/callbacks'],
  ])('redirects %s to the same address without the token', async (from, to) => {
    const response = await get(from);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`http://localhost${to}`);
  });

  it.each(['/auth/callback', '/pl/auth/callback', '/en/auth/callback'])('leaves %s its token', async path => {
    const response = await get(`${path}?token_hash=abc&type=magiclink`);
    expect(response.headers.get('location') ?? '').not.toMatch(/^http:\/\/localhost(\/(en|pl))?\/auth\/callback$/);
  });
});
