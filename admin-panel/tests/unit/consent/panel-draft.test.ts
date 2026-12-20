/** The "Consents" panel: stored settings ⇄ what the seller types, parser errors by code, extra CSP addresses. */
import { describe, expect, it } from 'vitest';
import { draftFromSettings, settingsFromDraft } from '@/lib/consent/external/panel';
import { formatConsentSnippet, parseConsentSnippet, prepareExternalConsent } from '@/lib/consent/external/snippet';
import { externalConsentCspSources } from '@/lib/consent/external/page';
import { buildContentSecurityPolicyWithNonce } from '@/lib/security/headers';

const code = (html: string) => { const r = parseConsentSnippet(html); return r.ok ? null : [r.code, r.value]; };

describe('parser error codes', () => {
  it.each([
    ['<iframe src="https://a.pl"></iframe>', ['element', 'iframe']],
    ['<script src="http://a.pl/c.js"></script>', ['https', undefined]],
    ['<script onload="x()" src="https://a.pl/c.js"></script>', ['attribute', 'onload']],
    ['<script src="https://a.pl/c.js">', ['unclosed', undefined]],
    ['<script src="https://a.pl/c.js">x()</script>', ['both', undefined]],
    [`<script>${'a'.repeat(8193)}</script>`, ['too_big', undefined]],
    ['<script>1</script>'.repeat(6), ['too_many', undefined]],
  ])('%s', (html, expected) => { expect(code(html)).toEqual(expected); });
});

describe('stored scripts back to pasted code', () => {
  it('survives the round trip', () => {
    const first = parseConsentSnippet('<script id="Cookiebot" src="https://consent.cookiebot.com/uc.js?a=1&b=2" data-cbid="x\'y" async></script><script>window.a = 1;</script>');
    if (!first.ok) throw new Error(first.error);
    const second = parseConsentSnippet(formatConsentSnippet(first.scripts));
    expect(second).toEqual(first);
  });
});

describe('panel draft', () => {
  it('keeps adapter, mapping and allowed addresses', () => {
    const stored = { adapter: 'klaro' as const, snippet: [{ src: 'https://cdn.kiprotect.com/klaro.js', attrs: { async: '' } }], mapping: { cookie: 'klaro', marketing: ['meta-pixel'] }, origins: ['https://api.example.pl'] };
    const draft = draftFromSettings(stored);
    expect(draft).toMatchObject({ adapter: 'klaro', cookie: 'klaro', marketing: 'meta-pixel', analytics: '' });
    const built = settingsFromDraft(draft);
    expect(built.error).toBeNull();
    const prepared = prepareExternalConsent(built.value);
    expect(prepared.ok && prepared.value).toEqual(stored);
  });

  it('TrackStack takes the JSON configuration block, pasted bare or in its script tag', () => {
    const config = { cookie: { name: 'cc_cookie' }, tools: ['ga4'] };
    for (const pasted of [JSON.stringify(config), `<script type="application/json" id="visitor-prefs-config">${JSON.stringify(config)}</script>`]) {
      const built = settingsFromDraft({ ...draftFromSettings(null), adapter: 'trackstack', code: pasted });
      expect(built.value).toMatchObject({ adapter: 'trackstack', snippet: [], trackstack: config });
    }
    expect(settingsFromDraft({ ...draftFromSettings(null), adapter: 'trackstack', code: '{oops' }).error).toEqual({ code: 'trackstack_json' });
    expect(draftFromSettings({ adapter: 'auto', snippet: [], trackstack: config }).adapter).toBe('trackstack');
  });

  it('TrackStack: a config TrackStack refuses, a cookie domain outside the shop and too many addresses are reported', () => {
    const ts = (config: unknown, origins: string[] = []) => settingsFromDraft({ ...draftFromSettings(null), adapter: 'trackstack', code: JSON.stringify(config), origins }, 'sklep.shop.org').error;
    expect(ts({ tools: ['hotjar'] })).toMatchObject({ code: 'trackstack_invalid', value: expect.stringContaining('tools') });
    expect(ts({ cookie: { domain: 'other.org' } })).toEqual({ code: 'trackstack_domain', value: 'other.org' });
    expect(ts({ cookie: { domain: 'shop.org' } })).toBeNull();
    const many = Array.from({ length: 8 }, (_, i) => `https://t${i}.shop.org`);
    expect(ts({ sgtmOrigins: many }, many.slice(0, 3))).toEqual({ code: 'origins_limit' });
  });

  it('reports the parser error of the typed code', () => {
    expect(settingsFromDraft({ ...draftFromSettings(null), code: '<style></style>' }).error).toEqual({ code: 'element', value: 'style' });
  });
});

describe('addresses the seller allowed', () => {
  const external = (origins: string[]) => ({ consent_provider: 'external', external_consent: { adapter: 'auto', snippet: [], origins } });

  it('go into the CSP', () => {
    expect(externalConsentCspSources(external(['https://consentcdn.example.com'])).connect).toContain('https://consentcdn.example.com');
  });

  it('accepts https origins only', () => {
    for (const bad of ['http://a.pl', 'https://a.pl/path', "https://a.pl; script-src 'unsafe-inline'", '*']) {
      expect(prepareExternalConsent({ adapter: 'auto', snippet: [], origins: [bad] }).ok, bad).toBe(false);
    }
  });

  it('the panel may open the shop in its own frame', () => {
    const frameSrc = buildContentSecurityPolicyWithNonce({ nonce: 'n' }).split(';').find(d => d.trim().startsWith('frame-src'))!;
    expect(frameSrc.trim().split(/\s+/)).toContain("'self'");
  });
});
