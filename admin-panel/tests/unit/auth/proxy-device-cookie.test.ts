/**
 * The proxy gives a browser its device cookie on page requests, only while it is missing (W461b).
 * @see src/proxy.ts
 */
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_COOKIE } from '@/lib/auth/magic-link/device-binding';
import { proxy } from '@/proxy';

const seenByPage = vi.hoisted(() => ({ cookie: null as string | null }));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }) }));
vi.mock('next-intl/middleware', () => ({
  default: () => (request: Request) => { seenByPage.cookie = request.headers.get('cookie'); return NextResponse.next(); },
}));

const DEVICE = 'A'.repeat(43);
const setCookies = (response: Response) => response.headers.getSetCookie().filter(line => line.startsWith(`${DEVICE_COOKIE}=`));

describe('proxy device cookie', () => {
  beforeEach(() => {
    vi.stubEnv('SELLF_MAINTENANCE_FILE', '/nonexistent/MAINTENANCE');
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:9');
    vi.stubEnv('SUPABASE_ANON_KEY', 'anon-key');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    seenByPage.cookie = null;
  });

  it('sets it on a page without the cookie and lets the same request read it', async () => {
    const response = await proxy(new NextRequest('http://localhost/pl/p/course'));
    const [line] = setCookies(response);
    expect(line).toMatch(/HttpOnly/i);
    expect(seenByPage.cookie).toBe(`${DEVICE_COOKIE}=${line.split(';')[0].slice(DEVICE_COOKIE.length + 1)}`);
  });

  it('sets it on the login page and on an auth redirect too', async () => {
    expect(setCookies(await proxy(new NextRequest('http://localhost/pl/login')))).toHaveLength(1);
    expect(setCookies(await proxy(new NextRequest('http://localhost/pl/dashboard')))).toHaveLength(1);
  });

  it('sends no Set-Cookie when the browser already has it', async () => {
    const response = await proxy(new NextRequest('http://localhost/pl/p/course', { headers: { cookie: `${DEVICE_COOKIE}=${DEVICE}` } }));
    expect(setCookies(response)).toHaveLength(0);
  });

  it('leaves API calls and form posts alone', async () => {
    expect(setCookies(await proxy(new NextRequest('http://localhost/api/health')))).toHaveLength(0);
    expect(setCookies(await proxy(new NextRequest('http://localhost/auth/callback', { method: 'POST' })))).toHaveLength(0);
  });
});
