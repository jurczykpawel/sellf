/**
 * Only a bare https origin goes into the Content-Security-Policy header, and saving the banner
 * settings refuses an address that has no such origin.
 */
import { describe, expect, it } from 'vitest';
import { externalConsentCspSources } from '@/lib/consent/external/page';
import { prepareExternalConsent } from '@/lib/consent/external/snippet';

const script = (src: string) => ({ adapter: 'auto', snippet: [{ src, attrs: {} }] });
const sgtm = (origin: string) => ({ adapter: 'auto', snippet: [], trackstack: { tools: ['ga4'], sgtmOrigins: [origin] } });
const umami = (src: string) => ({ adapter: 'auto', snippet: [], trackstack: { umami: { websiteId: '11111111-1111-4111-8111-111111111111', src } } });
const csp = (settings: unknown) => Object.values(externalConsentCspSources({ consent_provider: 'external', external_consent: settings })).flat();

const odd = ['https://a.example;frame-ancestors/x.js', 'https://*.example/x.js', 'https://a.example,b.example/x.js'];

describe.each([['banner script', script], ['sGTM server', sgtm], ['Umami script', umami]] as const)('%s', (_name, settings) => {
  it.each(odd)('saving refuses %s', (address) => {
    const result = prepareExternalConsent(settings(address));
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.errors.join()).toContain('plain host name');
  });
  it.each(odd)('a stored %s stays out of the header', (address) => {
    expect(csp(settings(address)).filter(source => source.includes('example'))).toEqual([]);
  });
});

describe('ordinary addresses', () => {
  it.each([
    [script('https://cdn.cookielaw.org/x.js'), 'https://cdn.cookielaw.org'],
    [sgtm('https://sgtm.shop.pl:8443'), 'https://sgtm.shop.pl:8443'],
    [umami('https://stats.shop.pl/script.js'), 'https://stats.shop.pl'],
  ])('save and reach the header: %o', (settings, origin) => {
    expect(prepareExternalConsent(settings)).toMatchObject({ ok: true });
    expect(csp(settings)).toContain(origin);
  });
});
