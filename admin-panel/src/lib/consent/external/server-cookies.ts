/**
 * Consent cookies the server can read itself, so the stored decision does not depend on what the
 * browser declares. Systems without a documented cookie (CookieYes, Didomi, TCF, Consent Mode)
 * keep the browser's declaration: a buyer can only misstate their own consent.
 */
import { categoriesFromCookieConsentValue, parseJsonCookie, readCookie, type ConsentCategories } from '@/lib/consent/categories';
import { resolveConfiguredAdapter } from '@/lib/consent/external/adapter-ids';
import type { ExternalConsentSettings } from '@/lib/consent/external/settings';

function decode(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** Cookiebot `CookieConsent`: `-1` (region without a consent requirement: consent) or a JS object literal. */
export function parseCookiebotCookie(raw: string): ConsentCategories | null {
  const value = decode(raw).trim();
  if (value === '-1') return { analytics: true, marketing: true };
  const flag = (name: string) => new RegExp(`(?:^|[{,])\\s*${name}\\s*:\\s*true\\b`).test(value);
  if (!/statistics\s*:/.test(value) && !/marketing\s*:/.test(value)) return null;
  return { analytics: flag('statistics'), marketing: flag('marketing') };
}

/** OneTrust `OptanonConsent`: query string with `groups=C0001:1,C0002:0,...`. */
export function parseOneTrustCookie(raw: string, analyticsGroups: string[], marketingGroups: string[]): ConsentCategories | null {
  const groups = new URLSearchParams(raw).get('groups');
  if (groups === null) return null;
  const granted = new Set(groups.split(',').filter(g => g.endsWith(':1')).map(g => g.slice(0, -2)));
  return { analytics: analyticsGroups.some(g => granted.has(g)), marketing: marketingGroups.some(g => granted.has(g)) };
}

/** Klaro: JSON `{ service: boolean }`; the seller names the services of each category. */
export function parseKlaroCookie(raw: string, analytics: string[], marketing: string[]): ConsentCategories | null {
  const parsed = parseJsonCookie(raw);
  if (!parsed) return null;
  return { analytics: analytics.some(s => parsed[s] === true), marketing: marketing.some(s => parsed[s] === true) };
}

/** Custom cookie: a category is granted when the cookie contains the text the seller entered for it. */
export function parseCustomCookie(raw: string, analytics: string[], marketing: string[]): ConsentCategories {
  const value = decode(raw);
  return { analytics: analytics.some(t => value.includes(t)), marketing: marketing.some(t => value.includes(t)) };
}

export const ONETRUST_DEFAULT_GROUPS = { analytics: ['C0002'], marketing: ['C0004'] };

function trackstackCookieName(settings: ExternalConsentSettings): string {
  const cookie = settings.trackstack?.cookie as { name?: unknown } | undefined;
  return typeof cookie?.name === 'string' && cookie.name ? cookie.name : 'cc_cookie';
}

/** Name of the cookie the server reads for these settings, or null when the system has no readable cookie. */
export function serverConsentCookieName(settings: ExternalConsentSettings): string | null {
  const m = settings.mapping ?? {};
  switch (resolveConfiguredAdapter(settings)) {
    case 'trackstack': return trackstackCookieName(settings);
    case 'vanilla': return m.cookie ?? 'cc_cookie';
    case 'cookiebot': return 'CookieConsent';
    case 'onetrust': return 'OptanonConsent';
    case 'klaro': return m.cookie ?? 'klaro';
    case 'custom': return m.cookie ?? null;
    default: return null;
  }
}

/** Categories from the request cookies; null = no readable cookie (keep the browser's declaration). */
export function readServerConsentCookie(settings: ExternalConsentSettings, cookieHeader: string | null): ConsentCategories | null {
  const name = serverConsentCookieName(settings);
  const raw = name ? readCookie(cookieHeader, name) : undefined;
  if (!raw) return null;
  const m = settings.mapping ?? {};
  switch (resolveConfiguredAdapter(settings)) {
    case 'trackstack':
    case 'vanilla': return categoriesFromCookieConsentValue(raw);
    case 'cookiebot': return parseCookiebotCookie(raw);
    case 'onetrust': return parseOneTrustCookie(raw, m.analytics ?? ONETRUST_DEFAULT_GROUPS.analytics, m.marketing ?? ONETRUST_DEFAULT_GROUPS.marketing);
    case 'klaro': return parseKlaroCookie(raw, m.analytics ?? [], m.marketing ?? []);
    case 'custom': return parseCustomCookie(raw, m.analytics ?? [], m.marketing ?? []);
    default: return null;
  }
}
