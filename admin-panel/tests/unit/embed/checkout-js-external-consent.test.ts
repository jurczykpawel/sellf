// @vitest-environment happy-dom
/** Embed loader in the "Banner from your site" mode: reads the seller's banner and sends its result with the order. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/lib/integrations/public-config', () => ({ getPublicIntegrationsConfig: async () => config.value }));
import { GET } from '@/app/embed/v1/checkout.js/route';

const external = {
  consent_provider: 'external',
  external_consent: { adapter: 'cookiebot', snippet: [{ src: 'https://consent.cookiebot.com/uc.js', attrs: { id: 'Cookiebot' } }], trackstack: { note: '</script><b>' }, mapping: { cookie: 'seller_consent' } },
};
type W = Window & Record<string, unknown>;
const w = window as unknown as W;
const bundle = readFileSync(resolve('public/embed/v1/consent-adapters.js'), 'utf8');
const body = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body);

beforeEach(() => { vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_test_x'); localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); delete w.Cookiebot; delete w.SellfConsent; document.head.innerHTML = ''; document.body.innerHTML = ''; });

describe('embed loader, external consent mode', () => {
  it('embeds the settings without the banner code and loads the adapters from the Sellf origin', async () => {
    config.value = external;
    const source = await (await GET()).text();
    expect(source).toContain('consent-adapters.js');
    expect(source).toContain('var sellfExternalConsent = ');
    expect(source).not.toContain('consent.cookiebot.com');
    expect(source).not.toContain('</script>');
    expect(source).toContain('\\u003c');
    expect(() => new Function(source)).not.toThrow();
  });
  it('Sellf mode does not load the adapters', async () => {
    config.value = { consent_provider: 'sellf' };
    const source = await (await GET()).text();
    expect(source).not.toContain('consent-adapters.js');
    expect(source).not.toContain('sellfExternalConsent = ');
  });

  async function runLoader(fetchMock: ReturnType<typeof vi.fn>) {
    config.value = external;
    const source = await (await GET()).text();
    const script = document.createElement('script');
    script.src = 'https://pay.example.test/embed/v1/checkout.js';
    Object.defineProperty(document, 'currentScript', { value: script, configurable: true });
    vi.stubGlobal('fetch', fetchMock);
    document.body.innerHTML = '<div data-sellf-embed data-product-slug="kurs"></div>';
    // the adapters script the loader appends: run the real bundle instead of fetching it
    const append = (node: Node) => Node.prototype.appendChild.call(document.head, node);
    vi.spyOn(document.head, 'appendChild').mockImplementation(((node: Node) => {
      const el = node as HTMLScriptElement;
      if (el.src?.endsWith('/embed/v1/consent-adapters.js')) { new Function(bundle)(); queueMicrotask(() => el.onload?.(new Event('load'))); return node; }
      return append(node);
    }) as typeof document.head.appendChild);
    new Function(source)();
  }
  const sessions = (m: ReturnType<typeof vi.fn>) => m.mock.calls.filter(c => String(c[0]).includes('/api/embed/checkout-session'));
  const ok = () => vi.fn(async () => new Response(JSON.stringify({ kind: 'paid', clientSecret: 'x' }), { status: 200 }));

  it('sends consent marketing after the seller banner accepts', async () => {
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: true } };
    const f = ok();
    await runLoader(f);
    await vi.waitFor(() => expect(sessions(f).length).toBeGreaterThan(0));
    expect(body(sessions(f)[0]).attribution.consent).toBe('marketing');
  });
  it('sends none when the banner does not answer within the limit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    w.Cookiebot = { hasResponse: false, consent: { statistics: false, marketing: false } };
    const f = ok();
    await runLoader(f);
    await vi.advanceTimersByTimeAsync(3100);
    await vi.waitFor(() => expect(sessions(f).length).toBeGreaterThan(0));
    expect(body(sessions(f)[0]).attribution.consent).toBe('none');
  });
});

describe('embed loader caching', () => {
  // The consent mode is written into the script: a long max-age keeps the old mode in shops for that long.
  it.each([external, { consent_provider: 'sellf' }])('lets browsers and CDNs keep the loader for 5 minutes', async (value) => {
    config.value = value;
    expect((await GET()).headers.get('Cache-Control')).toBe('public, max-age=300, stale-while-revalidate=60');
  });
});
