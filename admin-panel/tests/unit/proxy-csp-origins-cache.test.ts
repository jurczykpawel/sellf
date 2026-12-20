/**
 * The proxy caches the analytics / banner CSP origins for 5 minutes, but only in production.
 * Outside production (dev server, Playwright) every request reads them fresh, so a test that
 * changes the seller's banner code sees the CSP follow at once.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

const CONFIG_RPC = 'get_public_integrations_config';
const request = (path = '/checkout/test') => new NextRequest(new URL(`http://localhost${path}`));
const connectSrc = (res: Response) =>
  (res.headers.get('Content-Security-Policy') ?? '').split(';').find((d) => d.trim().startsWith('connect-src')) ?? '';

function stubConfig(nodeEnv: string) {
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.stubEnv('SUPABASE_URL', 'https://proj.supabase.co');
  vi.stubEnv('SUPABASE_ANON_KEY', 'anon-test-key');
  let origin = 'https://cmp-one.example';
  const fetchMock = vi.fn(async (url: unknown) => new Response(JSON.stringify(String(url).includes(CONFIG_RPC) ? {
    consent_provider: 'external',
    external_consent: { adapter: 'auto', snippet: [{ src: `${origin}/banner.js`, attrs: { async: '' } }] },
  } : null), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  const configReads = () => fetchMock.mock.calls.filter((args) => String(args[0]).includes(CONFIG_RPC)).length;
  return { configReads, switchTo: (next: string) => { origin = next; } };
}

describe('proxy CSP origins cache', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads the origins on every request outside production', async () => {
    const { configReads, switchTo } = stubConfig('test');
    const { proxy } = await import('@/proxy');
    expect(connectSrc(await proxy(request()))).toContain('https://cmp-one.example');
    switchTo('https://cmp-two.example');
    expect(connectSrc(await proxy(request()))).toContain('https://cmp-two.example');
    expect(configReads()).toBe(2);
  });

  it('keeps the origins for five minutes in production', async () => {
    const { configReads, switchTo } = stubConfig('production');
    const { proxy } = await import('@/proxy');
    expect(connectSrc(await proxy(request()))).toContain('https://cmp-one.example');
    switchTo('https://cmp-two.example');
    expect(connectSrc(await proxy(request()))).toContain('https://cmp-one.example');
    expect(configReads()).toBe(1);
  });

  it('adds the banner origins only on shop pages, never on the admin panel, sign-in or buyer account pages', async () => {
    stubConfig('test');
    const { proxy } = await import('@/proxy');
    for (const path of ['/pl/checkout/test', '/en/p/kurs', '/payment/success', '/pl/privacy']) {
      expect(connectSrc(await proxy(request(path))), path).toContain('https://cmp-one.example');
    }
    for (const path of ['/pl/admin/payments', '/en/dashboard', '/pl/login', '/en/my-products', '/pl/profile']) {
      const csp = connectSrc(await proxy(request(path)));
      expect(csp, path).toContain('connect-src');
      expect(csp, path).not.toContain('https://cmp-one.example');
    }
  });
});
