/**
 * The sign-in link request and logout act on the visitor's cookies, so both take a browser request
 * only from the shop's own pages, with an exact JSON media type.
 * @see src/lib/security/session-write-guard.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const requestMagicLink = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/request', () => ({ requestMagicLink }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { signOut } }) }));

import { POST as requestLink } from '@/app/api/auth/magic-link/route';
import { POST as logout } from '@/app/api/auth/logout/route';

const SHOP = 'https://shop.example.com';
const LINK = { email: 'a@b.com', captchaToken: 't', flow: 'login' };
const post = (path: string, body: string, headers: Record<string, string>) =>
  new NextRequest(`${SHOP}${path}`, { method: 'POST', headers: { cookie: 'sb-test-auth-token=x', ...headers }, body });
const ROUTES = [
  ['sign-in link request', (headers: Record<string, string>) => requestLink(post('/api/auth/magic-link', JSON.stringify(LINK), headers)), requestMagicLink],
  ['logout', (headers: Record<string, string>) => logout(post('/api/auth/logout', JSON.stringify({ returnUrl: '/login' }), headers)), signOut],
] as const;

beforeEach(() => {
  vi.stubEnv('SITE_URL', SHOP);
  requestMagicLink.mockReset().mockResolvedValue({ ok: true });
  signOut.mockReset().mockResolvedValue({ error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe.each(ROUTES)('%s', (_name, send, effect) => {
  it.each([
    ['a sister subdomain', { origin: 'https://blog.shop.example.com', 'content-type': 'application/json' }],
    ['another site without Origin', { 'sec-fetch-site': 'same-site', 'content-type': 'application/json' }],
    ['a text/plain body naming JSON in a parameter', { origin: SHOP, 'content-type': 'text/plain; application/json' }],
    ['a media type that only contains JSON', { origin: SHOP, 'content-type': 'application/jsonx' }],
  ])('answers 403 and does nothing for %s', async (_case, headers) => {
    const response = await send(headers as Record<string, string>);
    expect(response.status).toBe(403);
    expect(effect).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it.each(['application/json', 'application/json; charset=utf-8', 'Application/JSON ; charset=utf-8'])('serves the shop page sending %s', async contentType => {
    expect((await send({ origin: SHOP, 'content-type': contentType })).status).toBe(200);
    expect(effect).toHaveBeenCalled();
  });
});

describe('logout ends the session on the server first', () => {
  const send = (body: string) => logout(post('/api/auth/logout', body, { origin: SHOP, 'content-type': 'application/json' }));

  it.each([
    ['a return address that cannot be decoded', JSON.stringify({ returnUrl: '/p/x?a=%E0%A4%A' })],
    ['a null body', 'null'],
    ['a return address that is not text', JSON.stringify({ returnUrl: 7 })],
  ])('ends it and uses the default return for %s', async (_case, body) => {
    const response = await send(body);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(await response.json()).toEqual({ success: true, redirectUrl: '/' });
    expect(response.headers.get('set-cookie')).toContain('sb-test-auth-token=;');
  });
});

describe('logout while the sign-in server fails', () => {
  const send = () => logout(post('/api/auth/logout', JSON.stringify({ returnUrl: '/login' }), { origin: SHOP, 'content-type': 'application/json' }));
  it('ends the session on a second try', async () => {
    signOut.mockResolvedValueOnce({ error: { message: 'down' } });
    expect(await (await send()).json()).toEqual({ success: true, redirectUrl: '/login' });
    expect(signOut).toHaveBeenCalledTimes(2);
  });
  it('clears this device and sends it to the sign-in page that says so', async () => {
    signOut.mockResolvedValue({ error: { message: 'down' } });
    const response = await send();
    expect(await response.json()).toMatchObject({ success: false, redirectUrl: '/login?error=server_signout_failed' });
    expect(response.headers.get('set-cookie')).toContain('sb-test-auth-token=;');
  });
});
