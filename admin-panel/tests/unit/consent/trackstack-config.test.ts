/**
 * The TrackStack site config is checked on save with the rules of TrackStack itself. The vendor bundle
 * (public/vendor/trackstack/visitor-prefs.js) exports no validator, so the contract test runs that file
 * on each config and compares its verdict with Sellf's schema.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { prepareExternalConsent } from '@/lib/consent/external/snippet';
import { trackstackConfigSchema } from '@/lib/consent/external/trackstack-config';

const VENDOR = readFileSync(path.join(__dirname, '../../../public/vendor/trackstack/visitor-prefs.js'), 'utf8');

/** True when visitor-prefs.js refuses the config ("Invalid site consent config"). */
function vendorRejects(config: unknown): boolean {
  const w = new Window({ url: 'https://shop.example.org/pl' });
  const errors: string[] = [];
  const quiet = { ...console, error: (...args: unknown[]) => { errors.push(args.map(String).join(' ')); } };
  const block = w.document.createElement('script');
  block.id = 'visitor-prefs-config';
  block.textContent = JSON.stringify(config);
  w.document.head.appendChild(block);
  new Function('window', 'document', 'console', 'location', 'localStorage', VENDOR)
    .call(w, w, w.document, quiet, w.location, w.localStorage);
  w.happyDOM.abort();
  w.close();
  return errors.some(e => e.includes('Invalid site consent config'));
}

const VALID = { gtmId: 'GTM-ABC123', tools: ['ga4', 'meta-pixel'], policyHref: '/privacy', sgtmOrigins: ['https://t.shop.org'], cookie: { name: 'shop_consent', domain: 'shop.org', days: 30 } };
const CASES: [string, Record<string, unknown>][] = [
  ['valid', VALID],
  ['empty', {}],
  ['no tools, placeholder container', { gtmId: 'GTM-XXXXXXX' }],
  ['unknown tool', { ...VALID, tools: ['ga4', 'hotjar'] }],
  ['bad container id', { ...VALID, gtmId: 'gtm-abc' }],
  ['container without tools', { gtmId: 'GTM-ABC123', tools: [] }],
  ['gtmPath not a directory', { ...VALID, gtmPath: '/r9b5' }],
  ['gtmPath directory', { ...VALID, gtmPath: '/r9b5/' }],
  ['sgtm over http', { ...VALID, sgtmOrigins: ['http://t.shop.org'] }],
  ['sgtm not a URL', { ...VALID, sgtmOrigins: ['t.shop.org'] }],
  ['umami bad id', { ...VALID, umami: { websiteId: 'nope', src: 'https://stats.shop.org/script.js' } }],
  ['umami src without path', { ...VALID, umami: { websiteId: '0b8c2d5e-1111-2222-3333-444444444444', src: 'https://stats.shop.org' } }],
  ['umami valid', { ...VALID, umami: { websiteId: '0b8c2d5e-1111-2222-3333-444444444444', src: 'https://stats.shop.org/script.js' } }],
  ['cookie name upper case', { ...VALID, cookie: { name: 'Shop' } }],
  ['cookie storageKey dash', { ...VALID, cookie: { storageKey: 'a-b' } }],
  ['cookie domain leading dot', { ...VALID, cookie: { domain: '.shop.org' } }],
  ['cookie days zero', { ...VALID, cookie: { days: 0 } }],
  ['negative revision', { ...VALID, revision: -1 }],
  ['revision', { ...VALID, revision: 2 }],
  ['empty translations', { ...VALID, translations: {} }],
  ['translations without modals', { ...VALID, translations: { pl: { consentModal: {} } } }],
  ['source brand', { ...VALID, sourceBrand: 'my_shop' }],
  ['bad source brand', { ...VALID, sourceBrand: 'My Shop' }],
];

describe('TrackStack config schema', () => {
  it.each(CASES)('agrees with visitor-prefs.js: %s', (_name, config) => {
    expect(trackstackConfigSchema.safeParse(config).success).toBe(!vendorRejects(config));
  });

  it('asks for the privacy policy link when the container loads tools (TrackStack refuses to show the banner without it)', () => {
    expect(trackstackConfigSchema.safeParse({ gtmId: 'GTM-ABC123', tools: ['ga4'] }).success).toBe(false);
    expect(trackstackConfigSchema.safeParse({ gtmId: 'GTM-ABC123', tools: ['ga4'], translations: { pl: { consentModal: {}, preferencesModal: {} } } }).success).toBe(true);
  });

  it('asks for umami.src: without it TrackStack would send visits to its own default server', () => {
    expect(trackstackConfigSchema.safeParse({ umami: { websiteId: '0b8c2d5e-1111-2222-3333-444444444444' } }).success).toBe(false);
  });
});

describe('saving the TrackStack config', () => {
  const settings = (trackstack: Record<string, unknown>, origins?: string[]) => ({ adapter: 'trackstack', snippet: [], trackstack, ...(origins ? { origins } : {}) });

  it('refuses a config TrackStack would refuse, with its reason', () => {
    const result = prepareExternalConsent(settings({ tools: ['hotjar'] }), 'shop.org');
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors.join(' ')).toMatch(/tools/);
  });

  it('refuses a cookie domain that does not cover the shop, accepts the shop domain and its parent', () => {
    const bad = prepareExternalConsent(settings({ cookie: { domain: 'other.org' } }), 'sklep.shop.org');
    expect(!bad.ok && bad.errors.join(' ')).toMatch(/cookie\.domain/);
    expect(prepareExternalConsent(settings({ cookie: { domain: 'hop.org' } }), 'shop.org').ok).toBe(false);
    expect(prepareExternalConsent(settings({ cookie: { domain: 'shop.org' } }), 'sklep.shop.org').ok).toBe(true);
    expect(prepareExternalConsent(settings({ cookie: { domain: 'sklep.shop.org' } }), 'sklep.shop.org').ok).toBe(true);
  });

  it('counts the sGTM servers and the Umami server into the limit of 10 addresses', () => {
    const many = Array.from({ length: 30 }, (_, i) => `https://t${i}.shop.org`);
    expect(prepareExternalConsent(settings({ sgtmOrigins: many }), 'shop.org').ok).toBe(false);
    const six = many.slice(0, 6);
    expect(prepareExternalConsent(settings({ sgtmOrigins: six.slice(0, 5) }, six.slice(0, 5)), 'shop.org').ok).toBe(true);
    expect(prepareExternalConsent(settings({ sgtmOrigins: six, umami: { websiteId: '0b8c2d5e-1111-2222-3333-444444444444', src: 'https://stats.shop.org/script.js' } }, many.slice(10, 14)), 'shop.org').ok).toBe(false);
  });
});
