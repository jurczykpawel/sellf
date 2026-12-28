/**
 * W461b: an email link's one-time token is used only by the browser that asked for it (its device
 * cookie matches the link's `b`) or by a person who presses the sign-in button (POST). A mail scanner
 * that opens the link — with JavaScript, without the cookie — must leave the token unused.
 *
 * @see src/app/[locale]/auth/callback/route.ts
 * @see src/lib/auth/magic-link/device-binding.ts
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const verifyOtp = vi.hoisted(() => vi.fn());
const exchangeCodeForSession = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());
const checkRateLimit = vi.hoisted(() => vi.fn(async () => true));
const claimPendingFreeGrants = vi.hoisted(() => vi.fn(async () => 0));
const getUser = vi.hoisted(() => vi.fn());
const emailLinkAccount = vi.hoisted(() => vi.fn());
const getUserById = vi.hoisted(() => vi.fn());

vi.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, opts: { cookies: { setAll: (c: { name: string; value: string }[]) => void } }) => ({
    auth: {
      verifyOtp: async (...args: unknown[]) => {
        const result = await verifyOtp(...args);
        if (result.data?.session) opts.cookies.setAll([{ name: 'sb-test-auth-token', value: 'session' }]);
        return result;
      },
      exchangeCodeForSession, signOut, getUser,
    },
    rpc,
  }),
}));
vi.mock('@/lib/services/disposable-email', () => ({ DisposableEmailService: { validateEmail: async () => ({ isValid: true }) } }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit }));
vi.mock('@/lib/auth/magic-link/link-account', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/auth/magic-link/link-account')>(), emailLinkAccount,
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ auth: { admin: { getUserById } }, rpc: async () => ({ error: null }) }) }));
vi.mock('@/lib/services/pending-free-grants', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/services/pending-free-grants')>(), claimPendingFreeGrants,
}));

import { GET, POST } from '@/app/[locale]/auth/callback/route';
import { DEVICE_COOKIE, deviceBindingFor, ensureDeviceCookie } from '@/lib/auth/magic-link/device-binding';

const ORIGIN = 'https://shop.example.com';
const DEVICE = 'A'.repeat(43);
const OTHER_DEVICE = 'B'.repeat(43);
const TOKEN = 'pkce_0123456789abcdef0123456789abcdef0123456789abcdef01234567';
const USER = { id: 'user-1', email: 'buyer@example.com', app_metadata: {} };
const RETURN = '/pl/auth/product-access?product=course';

function emailLink(binding: string | null): string {
  const b = binding === null ? '' : `&b=${binding}`;
  return `${ORIGIN}/auth/callback?redirect_to=${encodeURIComponent(RETURN)}${b}&token_hash=${TOKEN}&type=magiclink`;
}

function open(url: string, cookie?: string): Promise<Response> {
  return GET(new NextRequest(url, cookie ? { headers: { cookie: `${DEVICE_COOKIE}=${cookie}` } } : undefined));
}

function press(fields: Record<string, string>, headers: Record<string, string> = { origin: ORIGIN }, path = '/auth/callback'): Promise<Response> {
  return POST(new NextRequest(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields).toString(),
  }));
}

/** Where the page answering a successful press goes on to. */
async function onward(response: Response): Promise<string | undefined> {
  expect(response.status).toBe(200);
  return (await response.text()).match(/<meta http-equiv="refresh" content="0;url=([^"]+)"/)?.[1];
}

/** The hidden fields of the sign-in form, as a browser would send them on a click. */
function formFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) {
    fields[match[1]] = match[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'");
  }
  return fields;
}

describe('email link bound to the requesting browser', () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.stubEnv('DEMO_MODE', 'false');
    vi.stubEnv('SITE_URL', ORIGIN);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_ANON_KEY', 'anon');
    verifyOtp.mockReset();
    verifyOtp.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    rpc.mockReset();
    rpc.mockResolvedValue({ data: false });
    checkRateLimit.mockReset();
    checkRateLimit.mockResolvedValue(true);
    getUser.mockReset();
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    claimPendingFreeGrants.mockClear();
    emailLinkAccount.mockReset();
    emailLinkAccount.mockResolvedValue({ status: 'owner', userId: USER.id });
    getUserById.mockReset();
    getUserById.mockResolvedValue({ data: { user: USER }, error: null });
  });

  /** Where a refused or failed link sends the browser: the login page, its error code and the kept return path. */
  function recovery(response: Response): { path: string; error: string | null; redirectTo: string | null } {
    const target = new URL(response.headers.get('location')!);
    return { path: target.pathname, error: target.searchParams.get('error'), redirectTo: target.searchParams.get('redirect_to') };
  }

  it('(a) a scanner without the cookie leaves the token; the requesting browser then signs in without a click', async () => {
    const link = emailLink(deviceBindingFor(DEVICE)!);

    const scanned = await open(link);
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(scanned.status).toBe(200);
    const page = await scanned.text();
    expect(page).toContain('method="post"');
    expect(page).not.toMatch(/<script|http-equiv="refresh"|onload=/i);
    expect(scanned.headers.get('cache-control')).toContain('no-store');

    const human = await open(link, DEVICE);
    expect(verifyOtp).toHaveBeenCalledTimes(1);
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: 'magiclink' });
    expect(human.status).toBe(307);
    expect(human.headers.get('location')).toBe(`${ORIGIN}${RETURN}`);
    expect(human.headers.get('set-cookie')).toContain('sb-test-auth-token=session');
  });

  it('(b) another device presses the button and is signed in at the destination', async () => {
    const page = await (await open(emailLink(deviceBindingFor(DEVICE)!), OTHER_DEVICE)).text();
    expect(verifyOtp).not.toHaveBeenCalled();
    const fields = formFields(page);
    expect(fields.token_hash).toBe(TOKEN);

    const response = await press(fields);
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: 'magiclink' });
    expect(await onward(response)).toBe(`${ORIGIN}${RETURN}`);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('set-cookie')).toContain('sb-test-auth-token=session');
  });

  it('answers a press with an uncached, unindexed page that links to the escaped destination', async () => {
    const response = await press({ token_hash: TOKEN, type: 'magiclink', redirect_to: '/loginwall/protect?id=0f8fad5b-d9cb-469f-a165-70867728950e&redirect=x' }, undefined, '/pl/auth/callback');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    const html = await response.text();
    const escaped = `${ORIGIN}/loginwall/protect?id=0f8fad5b-d9cb-469f-a165-70867728950e&amp;redirect=x`;
    expect(html).toContain(`content="0;url=${escaped}"`);
    expect(html).toContain(`<a href="${escaped}">Przejdź dalej</a>`);
    expect(html).not.toMatch(/<script|<form|token_hash/);
  });

  it.each([
    ['no binding in the link', null, DEVICE],
    ['a binding of another browser', deviceBindingFor(OTHER_DEVICE)!, DEVICE],
    ['no device cookie', deviceBindingFor(DEVICE)!, undefined],
    ['a malformed device cookie', deviceBindingFor('short')!, 'short'],
    ['a malformed binding', 'not-a-binding', DEVICE],
  ])('(c) %s never signs in on GET', async (_label, binding, cookie) => {
    const response = await open(emailLink(binding as string | null), cookie);
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(formFields(await response.text()).token_hash).toBe(TOKEN);
  });

  it.each([
    ['a foreign Origin', { origin: 'https://evil.test' }],
    ['a null Origin', { origin: 'null' }],
    ['no Origin from another site', { 'sec-fetch-site': 'cross-site' }],
    ['no Origin and no fetch metadata', {}],
  ])('(d) a POST with %s is refused with the login page, not JSON', async (_label, headers) => {
    const response = await press({ token_hash: TOKEN, type: 'magiclink' }, headers as Record<string, string>, '/pl/auth/callback');
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(response.status).toBe(303);
    expect(recovery(response)).toMatchObject({ path: '/pl/login', error: 'magic_link_invalid' });
  });

  it('accepts a same-origin POST without an Origin header when fetch metadata says so', async () => {
    const response = await press({ token_hash: TOKEN, type: 'magiclink' }, { 'sec-fetch-site': 'same-origin' });
    expect(verifyOtp).toHaveBeenCalled();
    expect(response.status).toBe(200);
  });

  /** A chunked POST: no Content-Length, the body arrives in pieces. */
  function pressStreamed(body: string): { response: Promise<Response>; pulled: () => number } {
    const chunk = 1024;
    let offset = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= body.length) return controller.close();
        controller.enqueue(new TextEncoder().encode(body.slice(offset, offset + chunk)));
        offset += chunk;
      },
    });
    const request = new NextRequest(`${ORIGIN}/auth/callback`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
      body: stream,
      duplex: 'half',
    });
    expect(request.headers.get('content-length')).toBeNull();
    return { response: POST(request), pulled: () => offset };
  }

  it('stops reading a body over 8 KiB that declares no length', async () => {
    const { response, pulled } = pressStreamed(`token_hash=${TOKEN}&type=magiclink&pad=${'x'.repeat(100_000)}`);
    expect((await response).status).toBe(303);
    expect(recovery(await response)).toMatchObject({ path: '/login', error: 'magic_link_invalid' });
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(pulled()).toBeLessThan(16_384);
  });

  it('signs in from a streamed form within the limit', async () => {
    const { response } = pressStreamed(`token_hash=${TOKEN}&type=magiclink&pad=${'x'.repeat(4000)}`);
    expect((await response).status).toBe(200);
    expect(verifyOtp).toHaveBeenCalledTimes(1);
  });

  it('limits button presses per client before using the token, and says so on the login page of the link', async () => {
    // checkRateLimit is also false when the limiter itself is unavailable (fail-closed).
    checkRateLimit.mockResolvedValueOnce(false);
    const response = await press({ token_hash: TOKEN, type: 'magiclink', redirect_to: RETURN });
    expect(checkRateLimit).toHaveBeenCalledWith('auth_callback_confirm', expect.any(Number), expect.any(Number));
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(response.status).toBe(303);
    expect(recovery(response)).toEqual({ path: '/pl/login', error: 'magic_link_busy', redirectTo: RETURN });
  });

  it.each([
    ['a malformed token', { token_hash: 'x', type: 'magiclink' }, 'application/x-www-form-urlencoded'],
    ['no token', { type: 'magiclink' }, 'application/x-www-form-urlencoded'],
    ['another content type', { token_hash: TOKEN }, 'text/plain'],
  ])('a POST with %s returns to the login page with a new-link form', async (_label, fields, contentType) => {
    const response = await press(fields as Record<string, string>, { origin: ORIGIN, 'content-type': contentType }, '/pl/auth/callback');
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(response.status).toBe(303);
    expect(recovery(response)).toMatchObject({ path: '/pl/login', error: 'magic_link_invalid' });
  });

  it('UX-11: a GET with a malformed token goes to the same error page instead of a button that cannot work', async () => {
    const response = await open(`${ORIGIN}/auth/callback?redirect_to=${encodeURIComponent(RETURN)}&token_hash=short&type=magiclink`);
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(response.status).toBe(307);
    expect(recovery(response)).toEqual({ path: '/pl/login', error: 'magic_link_invalid', redirectTo: RETURN });
  });

  it('UX-6: a signed-in buyer opening a server-sent link goes straight to the destination', async () => {
    getUser.mockResolvedValue({ data: { user: USER }, error: null });
    const response = await open(emailLink(null));
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${ORIGIN}${RETURN}`);
    expect(claimPendingFreeGrants).toHaveBeenCalledWith(expect.objectContaining({ user: USER }));
    expect(emailLinkAccount).toHaveBeenCalledWith(TOKEN);
  });

  it('UX-6: a signed-in browser opening a link that can no longer sign anyone in (used, or replaced by a newer one) goes on to the destination', async () => {
    getUser.mockResolvedValue({ data: { user: USER }, error: null });
    emailLinkAccount.mockResolvedValue({ status: 'none' });
    const response = await open(emailLink(null));
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(response.headers.get('location')).toBe(`${ORIGIN}${RETURN}`);
  });

  it('W467v-3: a link of ANOTHER account opened in a signed-in browser shows the button and names both accounts; the press signs in the link account', async () => {
    const admin = { id: 'admin-1', email: 'admin@shop.example.com', app_metadata: {} };
    getUser.mockResolvedValue({ data: { user: admin }, error: null });
    const response = await open(emailLink(null));
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(claimPendingFreeGrants).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('admin@shop.example.com');
    expect(html).toContain('buyer@example.com');
    expect(getUserById).toHaveBeenCalledWith(USER.id);
    expect(html).toContain('<form method="post"');

    const pressed = await press(formFields(html));
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: 'magiclink' });
    expect(await onward(pressed)).toBe(`${ORIGIN}${RETURN}`);
    expect(pressed.headers.get('set-cookie')).toContain('sb-test-auth-token=session');
  });

  it('W467v-3: when the link account cannot be read, a signed-in browser gets the button instead of a silent redirect', async () => {
    getUser.mockResolvedValue({ data: { user: USER }, error: null });
    emailLinkAccount.mockResolvedValue({ status: 'unknown' });
    const response = await open(emailLink(null));
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('buyer@example.com');
  });

  const ADMIN = { id: 'admin-1', email: 'admin@shop.example.com', app_metadata: {} };

  describe('opening links takes a slot of the request limit', () => {
    const limitOf = (identity: 'client' | 'account') => async (...args: unknown[]) => (args[3] ? 'account' : 'client') !== identity;

    it.each(['client', 'account'] as const)('a signed-in browser past the limit of its %s gets the sign-in button', async (identity) => {
      getUser.mockResolvedValue({ data: { user: ADMIN }, error: null });
      checkRateLimit.mockImplementation(limitOf(identity) as never);
      const response = await open(emailLink(null));
      expect(emailLinkAccount).not.toHaveBeenCalled();
      expect(getUserById).not.toHaveBeenCalled();
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).not.toContain('buyer@example.com');
      expect(formFields(html).token_hash).toBe(TOKEN);
    });

    it('a browser with a matching cookie past the limit gets the button and the token stays unused', async () => {
      checkRateLimit.mockResolvedValue(false);
      const response = await open(emailLink(deviceBindingFor(DEVICE)!), DEVICE);
      expect(verifyOtp).not.toHaveBeenCalled();
      expect(response.status).toBe(200);
      expect(formFields(await response.text()).token_hash).toBe(TOKEN);
    });

    it('the same holds when that browser is also signed in', async () => {
      getUser.mockResolvedValue({ data: { user: USER }, error: null });
      checkRateLimit.mockResolvedValueOnce(false);
      const response = await open(emailLink(deviceBindingFor(DEVICE)!), DEVICE);
      expect(verifyOtp).not.toHaveBeenCalled();
      expect(emailLinkAccount).not.toHaveBeenCalled();
      expect(response.status).toBe(200);
    });

    it('counts opens per client and per signed-in account, and names for signed-out visitors separately', async () => {
      await open(emailLink(null));
      expect(checkRateLimit.mock.calls).toEqual([['auth_callback_name', 20, 15]]);
      checkRateLimit.mockClear();
      getUser.mockResolvedValue({ data: { user: USER }, error: null });
      await open(emailLink(null));
      expect(checkRateLimit.mock.calls).toEqual([
        ['auth_callback_open', 20, 15],
        ['auth_callback_open', 20, 15, USER.id],
      ]);
    });
  });

  it('W467d: escapes the address of the link account', async () => {
    getUser.mockResolvedValue({ data: { user: ADMIN }, error: null });
    getUserById.mockResolvedValue({ data: { user: { id: USER.id, email: '"<img src=x>@evil.test' } }, error: null });
    const response = await open(emailLink(null));
    expect(response.headers.get('cache-control')).toContain('no-store');
    const html = await response.text();
    expect(html).toContain('&quot;&lt;img src=x&gt;@evil.test');
    expect(html).not.toContain('<img');
  });

  it.each([
    ['returns an error', () => getUserById.mockResolvedValue({ data: { user: null }, error: { status: 500 } })],
    ['throws', () => getUserById.mockRejectedValue(new Error('down'))],
  ])('W467d: when reading the link account address %s, the page names only the current account', async (_label, fail) => {
    getUser.mockResolvedValue({ data: { user: ADMIN }, error: null });
    fail();
    const response = await open(emailLink(null));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('admin@shop.example.com');
    expect(html).toContain('do którego należy ten link');
    expect(html).not.toContain('buyer@example.com');
  });

  it('W467d: never shows the full link account address without a session', async () => {
    const html = await (await open(emailLink(null))).text();
    expect(html).not.toContain(USER.email);
  });

  it('logs no_cookie for a browser whose cookie the proxy created on this request', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const bare = new NextRequest(emailLink(deviceBindingFor(DEVICE)!));
    const headers = new Headers(bare.headers);
    ensureDeviceCookie(bare, headers);
    await GET(new NextRequest(bare.url, { headers }));
    expect(info.mock.calls.map(call => call.join(' ')).join('\n')).toContain('device=unbound reason=no_cookie');
    info.mockRestore();
  });

  it('validates the POSTed destination like the link destination', async () => {
    const response = await press({ token_hash: TOKEN, type: 'magiclink', redirect_to: '//evil.test/x' });
    expect(await onward(response)).toBe(`${ORIGIN}/my-products`);
  });

  it('sends a used or expired token back to the login page in the link language', async () => {
    verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: { code: 'otp_expired' } });
    const response = await press({ token_hash: TOKEN, type: 'magiclink', redirect_to: RETURN });
    expect(response.status).toBe(303);
    const target = new URL(response.headers.get('location')!);
    expect(target.pathname).toBe('/pl/login');
    expect(target.searchParams.get('error')).toBe('magic_link_expired');
  });

  it('renders the button page in the link language with escaped fields', async () => {
    const polish = await (await open(emailLink(null))).text();
    expect(polish).toContain('lang="pl"');
    expect(polish).toContain('Kliknij, aby się zalogować');
    const english = await (await open(`${ORIGIN}/auth/callback?flow=login&locale=en&token_hash=${TOKEN}&type=magiclink`)).text();
    expect(english).toContain('lang="en"');
    expect(english).toContain('Click to sign in');
    const hostile = await (await open(`${ORIGIN}/auth/callback?flow=login&token_hash=${TOKEN}&type=%22%3E%3Cscript%3Ex&locale=%22%3E%3Cscript%3E`)).text();
    expect(hostile).toContain('&quot;&gt;&lt;script&gt;');
    expect(hostile).not.toContain('<script');
  });

  it('logs whether the link was bound, never the token', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    await open(emailLink(deviceBindingFor(DEVICE)!), DEVICE);
    await open(emailLink(deviceBindingFor(DEVICE)!));
    const lines = info.mock.calls.map(call => call.join(' '));
    expect(lines.some(line => line.includes('device=bound'))).toBe(true);
    expect(lines.some(line => line.includes('device=unbound'))).toBe(true);
    expect(lines.join('\n')).not.toContain(TOKEN);
    info.mockRestore();
  });

  it('keeps OAuth codes and provider errors on GET', async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    const oauth = await open(`${ORIGIN}/auth/callback?code=local-code`);
    expect(exchangeCodeForSession).toHaveBeenCalledWith('local-code');
    expect(oauth.status).toBe(307);
    const failed = await open(`${ORIGIN}/auth/callback?error=access_denied&error_code=otp_expired`);
    expect(new URL(failed.headers.get('location')!).searchParams.get('error')).toBe('magic_link_expired');
  });

  it.each([['en', '/auth/callback'], ['pl', '/pl/auth/callback']])('(%s) names the masked account of the link to a visitor who is not signed in', async (_locale, path) => {
    const html = await (await open(emailLink(null).replace('/auth/callback', path))).text();
    expect(html).toContain('b***@e***.com');
    expect(html).not.toContain(USER.email);
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it('looks up no account for a signed-out visitor past the open limit', async () => {
    checkRateLimit.mockResolvedValue(false);
    const html = await (await open(emailLink(null))).text();
    expect(emailLinkAccount).not.toHaveBeenCalled();
    expect(html).not.toContain('b***@');
  });

  it.each(['token_hash', 'type'])('refuses a link carrying %s twice, on GET and on the button press', async name => {
    const extra = name === 'token_hash' ? `token_hash=${'f'.repeat(56)}` : 'type=recovery';
    const link = emailLink(deviceBindingFor(DEVICE)!).replace('/auth/callback?', `/auth/callback?${extra}&`);
    const opened = await open(link, DEVICE);
    expect(recovery(opened)).toMatchObject({ path: '/pl/login', error: 'magic_link_invalid' });

    const body = new URLSearchParams({ token_hash: TOKEN, type: 'magiclink' });
    body.append(name, name === 'token_hash' ? 'f'.repeat(56) : 'recovery');
    const pressed = await POST(new NextRequest(`${ORIGIN}/auth/callback`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN }, body: body.toString(),
    }));
    expect(recovery(pressed)).toMatchObject({ path: '/login', error: 'magic_link_invalid' });
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it('asks for the button on an address change link even when the browser is signed in to that account', async () => {
    getUser.mockResolvedValue({ data: { user: USER }, error: null });
    const response = await open(`${ORIGIN}/auth/callback?token_hash=${TOKEN}&type=email_change`);
    expect(response.status).toBe(200);
    expect(formFields(await response.text())).toMatchObject({ token_hash: TOKEN, type: 'email_change' });
    expect(verifyOtp).not.toHaveBeenCalled();
  });
});

// Auth counts a code exchange against the app server's address, so one visitor gets the same limit as for email links.
it('does not exchange a code once the visitor is over the limit', async () => {
  vi.stubEnv('SITE_URL', ORIGIN);
  checkRateLimit.mockResolvedValue(false);
  exchangeCodeForSession.mockClear();
  const response = await GET(new NextRequest(`${ORIGIN}/auth/callback?code=abc`));
  expect(exchangeCodeForSession).not.toHaveBeenCalled();
  expect(response.headers.get('location')).toContain('error=magic_link_busy');
  expect(checkRateLimit).toHaveBeenCalledWith('auth_callback_open', 20, 15);
  checkRateLimit.mockResolvedValue(true);
});
