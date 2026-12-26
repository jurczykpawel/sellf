/** One consent decision: categories → level, and the cookies the server trusts for each mode. */
import { describe, expect, it } from 'vitest';
import { consentFromCategories, categoriesFromCookieConsentValue } from '@/lib/consent/categories';
import { parseCookiebotCookie, parseOneTrustCookie, parseKlaroCookie, parseCustomCookie, readServerConsentCookie } from '@/lib/consent/external/server-cookies';
import { resolveRequestConsent, trustedRequestConsent } from '@/lib/consent/server';
import { detectAdapterFromSnippet, resolveConfiguredAdapter, type ExternalConsentSettings } from '@/lib/consent/external/settings';

const enc = (v: unknown) => encodeURIComponent(JSON.stringify(v));
const ext = (s: Partial<ExternalConsentSettings>) => ({ consent_provider: 'external', external_consent: { adapter: 'auto', snippet: [], ...s } });

describe('consentFromCategories', () => {
  it('maps categories to the stored level, unknown = none', () => {
    expect(consentFromCategories({ analytics: false, marketing: false })).toBe('none');
    expect(consentFromCategories({ analytics: true, marketing: false })).toBe('analytics');
    expect(consentFromCategories({ analytics: false, marketing: true })).toBe('marketing');
    expect(consentFromCategories('unknown')).toBe('none');
    expect(consentFromCategories(null)).toBe('none');
  });
  it('reads categories (not services) from a cookieconsent cookie', () => {
    expect(categoriesFromCookieConsentValue(enc({ categories: ['necessary', 'marketing'], services: { marketing: [] } }))).toEqual({ analytics: false, marketing: true });
    expect(categoriesFromCookieConsentValue('not json')).toBeNull();
  });
});

describe('server cookie parsers', () => {
  it('Cookiebot: -1 and the JS object literal', () => {
    expect(parseCookiebotCookie('-1')).toEqual({ analytics: true, marketing: true });
    const raw = encodeURIComponent("{stamp:'abc==',necessary:true,preferences:false,statistics:true,marketing:false,method:'explicit',ver:1}");
    expect(parseCookiebotCookie(raw)).toEqual({ analytics: true, marketing: false });
    expect(parseCookiebotCookie('garbage')).toBeNull();
  });
  it('OneTrust groups= with default and custom group ids', () => {
    const raw = 'isGpcEnabled=0&datestamp=x&groups=C0001%3A1%2CC0002%3A0%2CC0004%3A1';
    expect(parseOneTrustCookie(raw, ['C0002'], ['C0004'])).toEqual({ analytics: false, marketing: true });
    expect(parseOneTrustCookie('datestamp=x', ['C0002'], ['C0004'])).toBeNull();
  });
  it('Klaro JSON and custom text', () => {
    expect(parseKlaroCookie(enc({ ga: true, fb: false }), ['ga'], ['fb'])).toEqual({ analytics: true, marketing: false });
    expect(parseCustomCookie('analytics:false|marketing:true', ['analytics:true'], ['marketing:true'])).toEqual({ analytics: false, marketing: true });
  });
  it('reads the cookie of the configured adapter only', () => {
    const settings = { adapter: 'cookiebot' as const, snippet: [] };
    expect(readServerConsentCookie(settings, 'CookieConsent=-1')).toEqual({ analytics: true, marketing: true });
    expect(readServerConsentCookie({ adapter: 'cookieyes', snippet: [] }, 'cookieyes-consent=x')).toBeNull();
  });
});

describe('request consent (cookie wins over the browser declaration)', () => {
  it('Sellf mode: banner categories decide', () => {
    const cookie = `sellf_consent_v3=${enc({ categories: ['necessary', 'marketing'], services: { marketing: [] } })}`;
    expect(trustedRequestConsent({ consent_provider: 'sellf' }, cookie)).toBe('marketing');
    expect(resolveRequestConsent(null, cookie, 'none')).toBe('marketing');
    expect(resolveRequestConsent(null, '', 'analytics')).toBe('none');
  });
  it('external mode: TrackStack cookie named in its config; Sellf banner cookie ignored', () => {
    const config = ext({ trackstack: { cookie: { name: 'tsa_consent' } } });
    const sellf = `sellf_consent_v3=${enc({ categories: ['marketing'] })}`;
    expect(trustedRequestConsent(config, sellf)).toBeNull();
    expect(resolveRequestConsent(config, `tsa_consent=${enc({ categories: ['analytics'] })}`, 'marketing')).toBe('analytics');
  });
  it('external mode without a readable cookie keeps the declaration', () => {
    expect(resolveRequestConsent(ext({ adapter: 'tcf' }), 'x=1', 'marketing')).toBe('marketing');
    expect(resolveRequestConsent(ext({ adapter: 'tcf' }), 'x=1', 'bogus')).toBe('none');
  });
});

describe('adapter from pasted code', () => {
  it('recognises script hosts', () => {
    expect(detectAdapterFromSnippet([{ src: 'https://consent.cookiebot.com/uc.js', attrs: {} }])).toBe('cookiebot');
    expect(detectAdapterFromSnippet([{ src: 'https://cdn.cookielaw.org/scripttemplates/otSDKStub.js', attrs: {} }])).toBe('onetrust');
    expect(detectAdapterFromSnippet([{ src: 'https://cdn-cookieyes.com/client_data/x/script.js', attrs: {} }])).toBe('cookieyes');
    expect(detectAdapterFromSnippet([{ src: 'https://example.com/a.js', attrs: {} }])).toBeNull();
    expect(resolveConfiguredAdapter({ adapter: 'auto', snippet: [], trackstack: {} })).toBe('trackstack');
  });
});
