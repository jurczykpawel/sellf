/**
 * Purchase attribution on Sellf's own checkout pages (browser only).
 *
 * Consent comes from Sellf's cookie banner (vanilla-cookieconsent categories); without it the
 * checkout sends only the URL it was opened with and stores nothing.
 *
 * @see src/lib/attribution/collect.ts
 */

import { ATTRIBUTION_STORAGE_KEY, collectAttribution } from '@/lib/attribution/collect';
import { CONSENT_COOKIE_NAME } from '@/lib/constants';
import { categoriesFromCookieConsentValue, consentFromCategories, readCookie } from '@/lib/consent/categories';
import { currentConsentLevel, isExternalConsentMode, setExternalConsentMode, settleConsentLevel } from '@/lib/consent/browser';
import { externalSettings, type ConsentModeConfig } from '@/lib/consent/external/settings';
import type { AttributionConsent, AttributionPayload } from '@/lib/attribution/collect';

/** Sellf banner cookie → stored level (kept for callers that pass a Cookie header). */
export function consentFromCookie(cookieHeader: string): AttributionConsent {
  return consentFromCategories(categoriesFromCookieConsentValue(readCookie(cookieHeader, CONSENT_COOKIE_NAME)));
}

function collectBrowserAttribution(consent: AttributionConsent, href: string, referrer: string): AttributionPayload | undefined {
  try {
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY); } catch { stored = null; }
    const result = collectAttribution({
      href,
      referrer,
      now: Date.now(),
      consent,
      stored,
    });
    try {
      if (result.store) window.localStorage.setItem(ATTRIBUTION_STORAGE_KEY, result.store);
      else window.localStorage.removeItem(ATTRIBUTION_STORAGE_KEY);
    } catch {
      // Storage blocked (private mode): the payload still carries the current visit.
    }
    return result.payload;
  } catch {
    return undefined;
  }
}

/**
 * The visit and its consent. Waits for the seller's consent system (up to 3 s) instead of recording `none` before
 * it has answered; pass the tracking config where this can run before TrackingProvider has started that system.
 */
export async function readBrowserAttribution(config?: ConsentModeConfig | null): Promise<AttributionPayload | undefined> {
  if (typeof window === 'undefined') return undefined;
  if (externalSettings(config)) setExternalConsentMode(true);
  // The visit is the page of this call, even if the buyer navigates while the answer is awaited. With the
  // Sellf banner nothing is awaited: the visit is recorded synchronously.
  const { href } = window.location;
  const { referrer } = document;
  const consent = isExternalConsentMode() ? await settleConsentLevel() : currentConsentLevel();
  return collectBrowserAttribution(consent, href, referrer);
}
