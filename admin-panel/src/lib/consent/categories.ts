/**
 * One decision about consent for both modes (Sellf banner and the seller's own consent system):
 * every source is reduced to two categories, and the categories to the level stored with an order.
 * Isomorphic (browser and server), no imports.
 *
 * @see docs/agents/features/consent-providers.md
 */

export type ConsentLevel = 'none' | 'analytics' | 'marketing';
export interface ConsentCategories { analytics: boolean; marketing: boolean }
/** `'unknown'`: no decision yet (banner unanswered, nothing detected, API error). Counts as no consent. */
export type ExternalConsent = ConsentCategories | 'unknown';

export const NO_CONSENT: ConsentCategories = { analytics: false, marketing: false };

export function consentFromCategories(categories: ConsentCategories | 'unknown' | null | undefined): ConsentLevel {
  if (!categories || categories === 'unknown') return 'none';
  if (categories.marketing) return 'marketing';
  return categories.analytics ? 'analytics' : 'none';
}

export function categoriesFromLevel(level: ConsentLevel): ConsentCategories {
  return { analytics: level !== 'none', marketing: level === 'marketing' };
}

export function isConsentLevel(value: unknown): value is ConsentLevel {
  return value === 'none' || value === 'analytics' || value === 'marketing';
}

function decodeOnce(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** JSON cookie value, URL-encoded or not; null when it is not an object. */
export function parseJsonCookie(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  for (const candidate of [decodeOnce(raw), raw]) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { /* try the next form */ }
  }
  return null;
}

/** vanilla-cookieconsent v3 cookie (Sellf banner, TrackStack): `{ categories: [...] }`. */
export function categoriesFromCookieConsentValue(raw: string | null | undefined): ConsentCategories | null {
  const parsed = parseJsonCookie(raw);
  if (!parsed || !Array.isArray(parsed.categories)) return null;
  const list = parsed.categories as unknown[];
  return { analytics: list.includes('analytics'), marketing: list.includes('marketing') };
}

/** Value of one cookie from a `Cookie` header or `document.cookie`. */
export function readCookie(cookieHeader: string | null | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const prefix = `${name}=`;
  const entry = cookieHeader.split(';').map(part => part.trim()).find(part => part.startsWith(prefix));
  return entry ? entry.slice(prefix.length) : undefined;
}
