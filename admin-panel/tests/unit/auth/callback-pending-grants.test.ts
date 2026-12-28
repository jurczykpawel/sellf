/**
 * /auth/callback grants pending free products on every sign-in
 * (magic link of any flow, OAuth), skipping the product the redirect's
 * /auth/product-access step grants itself (keeps success_url / OTO page).
 *
 * @see src/app/[locale]/auth/callback/route.ts
 * @see src/lib/services/pending-free-grants.ts
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const claimPendingFreeGrants = vi.hoisted(() => vi.fn());
const exchangeCodeForSession = vi.hoisted(() => vi.fn());
const verifyOtp = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());
const prepare = vi.hoisted(() => vi.fn(async () => ({ ok: false }) as Record<string, unknown>));
vi.mock('@/lib/services/free-grant-context', () => ({ prepareFreeGrantRequest: prepare }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }));
const validateEmail = vi.hoisted(() => vi.fn(async () => ({ isValid: true })));

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { verifyOtp, exchangeCodeForSession, signOut }, rpc }),
}));
vi.mock('@/lib/services/disposable-email', () => ({
  DisposableEmailService: { validateEmail },
}));
vi.mock('@/lib/services/pending-free-grants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/services/pending-free-grants')>();
  return { ...actual, claimPendingFreeGrants };
});

import { GET } from '@/app/[locale]/auth/callback/route';
import { boundCallbackRequest } from '../../helpers/device-link';
import { buildFreeProductMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';

const USER = {
  id: 'user-1',
  email: 'buyer@example.com',
  app_metadata: { pending_free_grants: ['p-1'] },
};

function callback(query: string): Promise<Response> {
  return GET(boundCallbackRequest(`https://shop.example.com/auth/callback?${query}`));
}

describe('auth callback pending free grants', () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.stubEnv('DEMO_MODE', 'false');
    vi.stubEnv('SITE_URL', 'https://shop.example.com');
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_ANON_KEY', 'anon');
    claimPendingFreeGrants.mockReset();
    claimPendingFreeGrants.mockResolvedValue(1);
    verifyOtp.mockReset();
    verifyOtp.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    rpc.mockReset();
    rpc.mockResolvedValue({ data: false });
  });

  it.each(['pl', 'en'])('keeps %s for a plain login while preserving the role destination', async locale => {
    for (const admin of [false, true]) {
      rpc.mockResolvedValueOnce({ data: admin });
      const response = await callback(`flow=login&locale=${locale}&type=magiclink&token_hash=pkce_0123456789abcdef`);
      expect(response.headers.get('location')).toBe(`https://shop.example.com/${locale}/${admin ? 'dashboard' : 'my-products'}`);
    }
  });

  it('claims pending grants on a plain login and still lands on my-products', async () => {
    const response = await callback('flow=login&type=magiclink&token_hash=pkce_0123456789abcdef');

    expect(claimPendingFreeGrants).toHaveBeenCalledWith(
      expect.objectContaining({ user: USER, skipSlug: undefined }),
    );
    expect(response.headers.get('location')).toBe('https://shop.example.com/my-products');
  });

  it('skips the product the product-access redirect grants itself', async () => {
    const redirectTo = encodeURIComponent('/auth/product-access?product=widget&success_url=x');
    const response = await callback(`redirect_to=${redirectTo}&type=magiclink&token_hash=pkce_0123456789abcdef`);

    expect(claimPendingFreeGrants).toHaveBeenCalledWith(expect.objectContaining({ skipSlug: 'widget' }));
    expect(response.headers.get('location')).toContain('/auth/product-access?product=widget');
  });

  it.each(['/affiliates/apply', '/pl/affiliates/apply', '/en/affiliates/apply', '/auth/product-access?product=course', '/pl/auth/product-access?product=course', '/en/auth/product-access?product=course&coupon=SAVE'])('retains supported arrival destination %s', async path => {
    const response = await callback(`redirect_to=${encodeURIComponent(path)}&type=magiclink&token_hash=pkce_0123456789abcdef`);
    expect(response.headers.get('location')).toBe(`https://shop.example.com${path}`);
  });

  it('keeps the nested success query intact through arrival', async () => {
    const link = new URL(buildFreeProductMagicLinkRedirect({ origin: 'https://shop.example.com', productSlug: 'course', locale: 'pl', successUrl: '/thanks?a=1&b=2' }));
    const response = await callback(`${link.searchParams.toString()}&type=magiclink&token_hash=pkce_0123456789abcdef`);
    const destination = new URL(response.headers.get('location')!);
    expect(destination.pathname).toBe('/pl/auth/product-access');
    expect(destination.searchParams.get('success_url')).toBe('/thanks?a=1&b=2');
    expect([...destination.searchParams.keys()]).toEqual(['product', 'success_url']);
  });

  it.each(['/dashboard', '//elsewhere.test', '/\t/elsewhere.test', '/%09/elsewhere.test', '%2Fpl%2Faffiliates%2Fapply', 'https://shop.example.com/pl/affiliates/apply', '/auth/product-access?product=course&return_url=/dashboard'])('uses the account default for unsupported arrival %j', async path => {
    const response = await callback(`redirect_to=${encodeURIComponent(path)}&type=magiclink&token_hash=pkce_0123456789abcdef`);
    expect(response.headers.get('location')).toBe('https://shop.example.com/my-products');
  });

  it('uses the admin default for an unsupported arrival destination', async () => {
    rpc.mockResolvedValueOnce({ data: true });
    const response = await callback('redirect_to=%2Fother&type=magiclink&token_hash=pkce_0123456789abcdef');
    expect(response.headers.get('location')).toBe('https://shop.example.com/dashboard');
  });

  it.each(['/pl/affiliates/apply', '/en/affiliates/apply'])('retains the parsed OAuth return cookie %s', async path => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    const response = await GET(new NextRequest('https://shop.example.com/auth/callback?code=local-code', { headers: { cookie: `sf_oauth_redirect=${encodeURIComponent(path)}` } }));
    expect(response.headers.get('location')).toBe(`https://shop.example.com${path}`);
    expect(response.cookies.get('sf_oauth_redirect')?.value).toBe('');
  });

  it('retains the complete nested query in the parsed OAuth return cookie', async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    const link = new URL(buildFreeProductMagicLinkRedirect({ origin: 'https://shop.example.com', productSlug: 'course', locale: 'pl', successUrl: '/thanks?a=1&b=2' }));
    const path = link.searchParams.get('redirect_to')!;
    const response = await GET(new NextRequest('https://shop.example.com/auth/callback?code=local-code', { headers: { cookie: `sf_oauth_redirect=${encodeURIComponent(path)}` } }));
    expect(response.headers.get('location')).toBe(`https://shop.example.com${path}`);
    expect(new URL(response.headers.get('location')!).searchParams.get('success_url')).toBe('/thanks?a=1&b=2');
    expect(claimPendingFreeGrants).toHaveBeenCalledWith(expect.objectContaining({ skipSlug: 'course' }));
    expect(response.cookies.get('sf_oauth_redirect')?.value).toBe('');
  });

  it('uses the account default for a noncanonical parsed OAuth cookie', async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    const value = encodeURIComponent('/pl/affiliates/apply');
    const response = await GET(new NextRequest('https://shop.example.com/auth/callback?code=local-code', { headers: { cookie: `sf_oauth_redirect=${encodeURIComponent(value)}` } }));
    expect(response.headers.get('location')).toBe('https://shop.example.com/my-products');
  });

  it.each(['', '/other'])('uses the account default for explicit unsupported arrival %j even with an OAuth cookie', async path => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    const response = await GET(new NextRequest(`https://shop.example.com/auth/callback?code=local-code&redirect_to=${encodeURIComponent(path)}`, { headers: { cookie: `sf_oauth_redirect=${encodeURIComponent('/pl/affiliates/apply')}` } }));
    expect(response.headers.get('location')).toBe('https://shop.example.com/my-products');
  });

  it.each(['', '/en', '/pl'])('retains the complete loginwall destination for email and OAuth with prefix %s', async prefix => {
    const path = `${prefix}/loginwall/protect?id=a1b2c3d4-e5f6-4890-abcd-ef0123456789&redirect=${encodeURIComponent('https://customer.example/course?a=1&b=2')}`;
    const emailResponse = await callback(`redirect_to=${encodeURIComponent(path)}&type=magiclink&token_hash=pkce_0123456789abcdef`);
    expect(emailResponse.headers.get('location')).toBe(`https://shop.example.com${path}`);
    exchangeCodeForSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    const oauthResponse = await GET(new NextRequest('https://shop.example.com/auth/callback?code=local-code', { headers: { cookie: `sf_oauth_redirect=${encodeURIComponent(path)}` } }));
    expect(oauthResponse.headers.get('location')).toBe(`https://shop.example.com${path}`);
    expect(oauthResponse.cookies.get('sf_oauth_redirect')?.value).toBe('');
  });

  it('retains the parsed OAuth return cookie', async () => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    const path = '/auth/product-access?product=course&success_url=%2Fthanks%3Fa%3D1%26b%3D2';
    const response = await GET(new NextRequest('https://shop.example.com/auth/callback?code=local-code', { headers: { cookie: `sf_oauth_redirect=${encodeURIComponent(path)}` } }));
    expect(response.headers.get('location')).toBe(`https://shop.example.com${path}`);
  });

  it.each(['/other', '/\t/elsewhere.test', '/auth/product-access?product=course&return_url=/dashboard'])('uses the account default for unsupported OAuth return cookie %j', async path => {
    exchangeCodeForSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    const response = await GET(new NextRequest('https://shop.example.com/auth/callback?code=local-code', { headers: { cookie: `sf_oauth_redirect=${encodeURIComponent(path)}` } }));
    expect(response.headers.get('location')).toBe('https://shop.example.com/my-products');
  });

  it('identifies a used token as expired instead of a missing browser session', async () => {
    verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: { code: 'otp_expired' } });
    const response = await callback('type=signup&token_hash=pkce_used_0123456789');
    expect(response.headers.get('location')).toBe('https://shop.example.com/login?error=magic_link_expired');
  });

  it('retains the browser session message for PKCE without a verifier', async () => {
    exchangeCodeForSession.mockResolvedValueOnce({ data: { session: null }, error: { code: 'bad_code_verifier' } });
    const response = await callback('code=unused');
    expect(response.headers.get('location')).toBe('https://shop.example.com/login?error=session_lost');
  });

  it('does not claim when the sign-in failed' , async () => {
    verifyOtp.mockResolvedValueOnce({ data: { session: null }, error: { message: 'expired' } });

    await callback('flow=login&type=magiclink&token_hash=pkce_0123456789abcdef');

    expect(claimPendingFreeGrants).not.toHaveBeenCalled();
  });
});

describe('demo auth callback', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('declines code exchange in demo mode', async () => {
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('SITE_URL', 'https://shop.example.com');
    vi.clearAllMocks();
    const response = await callback('code=abc');
    expect(response.headers.get('location')).toBe('https://shop.example.com/login?error=demo_mode');
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(response.cookies.getAll()).toEqual([]);
  });

  it.each(['magiclink', 'recovery', 'invite', 'email_change', 'signup'])('declines %s callbacks', async (type) => {
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('SITE_URL', 'https://shop.example.com');
    vi.clearAllMocks();
    const response = await callback(`type=${type}&token_hash=pkce_0123456789abcdef`);
    expect(response.headers.get('location')).toBe('https://shop.example.com/login?error=demo_mode');
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(claimPendingFreeGrants).not.toHaveBeenCalled();
    expect(response.cookies.getAll()).toEqual([]);
  });
});

describe('auth error return destination', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('explains a rejected email and retains the supported destination', async () => {
    vi.stubEnv('DEMO_MODE', 'false'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
    validateEmail.mockResolvedValueOnce({ isValid: false }); signOut.mockClear(); claimPendingFreeGrants.mockClear();
    verifyOtp.mockResolvedValueOnce({ data: { session: { user: USER } }, error: null });
    const target = '/auth/product-access?product=course';
    const response = await callback(`type=signup&token_hash=pkce_valid_0123456789&redirect_to=${encodeURIComponent(target)}`);
    const url = new URL(response.headers.get('location')!);
    expect(url.pathname).toBe('/login'); expect(url.searchParams.get('error')).toBe('disposable_email');
    expect(url.searchParams.get('redirect_to')).toBe(target);
    expect(signOut).toHaveBeenCalledOnce(); expect(claimPendingFreeGrants).not.toHaveBeenCalled();
  });
  it.each(['', 'type=signup&token_hash=pkce_used_0123456789&'])('keeps the supported destination when a link fails (%s)', async prefix => {
    vi.stubEnv('DEMO_MODE', 'false'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
    verifyOtp.mockResolvedValue({ data: { session: null }, error: { code: 'otp_expired' } });
    const target = '/pl/auth/product-access?product=course';
    const url = new URL((await callback(`${prefix}redirect_to=${encodeURIComponent(target)}`)).headers.get('location')!);
    expect(url.pathname).toBe('/pl/login');
    expect(url.searchParams.get('redirect_to')).toBe(target);
  });
  it.each(['https://elsewhere.example/path', '//elsewhere.example/path'])('omits unsupported recovery destination %s', async target => {
    vi.stubEnv('DEMO_MODE', 'false'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
    const response = await callback(`redirect_to=${encodeURIComponent(target)}`);
    const url = new URL(response.headers.get('location')!);
    expect(url.origin).toBe('https://shop.example.com');
    expect(url.pathname).toBe('/login');
    expect(url.searchParams.has('redirect_to')).toBe(false);
  });
});

describe('auth callback after an external sign-in on a free product', () => {
  beforeEach(() => {
    vi.stubEnv('DEMO_MODE', 'false');
    vi.stubEnv('SITE_URL', 'https://shop.example.com');
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_ANON_KEY', 'anon');
    claimPendingFreeGrants.mockResolvedValue(0);
    exchangeCodeForSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    rpc.mockResolvedValue({ data: false });
    prepare.mockReset();
    prepare.mockResolvedValue({ ok: true, requestId: '6f0b3c1e-0000-4000-8000-000000000001' });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('saves the request of the clicked product for the signed-in address and carries it in the link', async () => {
    const request = boundCallbackRequest('https://shop.example.com/auth/callback?code=abc');
    request.cookies.set('sf_oauth_redirect', '/auth/product-access?product=widget');
    request.cookies.set('sf_free_claim', 'widget');
    const response = await GET(request);
    expect(prepare).toHaveBeenCalledWith(expect.anything(), USER.email, 'widget', {});
    expect(response.headers.get('location')).toBe('https://shop.example.com/auth/product-access?product=widget&free_grant=6f0b3c1e-0000-4000-8000-000000000001');
  });

  it.each([['the sign-in form alone', undefined], ['a click on another product', 'gadget']])('saves nothing after %s', async (_name, clicked) => {
    const request = boundCallbackRequest('https://shop.example.com/auth/callback?code=abc');
    request.cookies.set('sf_oauth_redirect', '/auth/product-access?product=widget');
    if (clicked) request.cookies.set('sf_free_claim', clicked);
    const response = await GET(request);
    expect(prepare).not.toHaveBeenCalled();
    expect(response.headers.get('location')).toBe('https://shop.example.com/auth/product-access?product=widget');
  });

  it('saves nothing for a product-access address that arrived in the link itself', async () => {
    const response = await GET(boundCallbackRequest(`https://shop.example.com/auth/callback?code=abc&redirect_to=${encodeURIComponent('/auth/product-access?product=widget')}`));
    expect(prepare).not.toHaveBeenCalled();
    expect(response.headers.get('location')).toBe('https://shop.example.com/auth/product-access?product=widget');
  });
});
