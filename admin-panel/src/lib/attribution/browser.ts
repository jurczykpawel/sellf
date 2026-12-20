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
import { currentConsentLevel, settleConsentLevel } from '@/lib/consent/browser';
import type { AttributionConsent, AttributionPayload } from '@/lib/attribution/collect';

/** Sellf banner cookie → stored level (kept for callers that pass a Cookie header). */
export function consentFromCookie(cookieHeader: string): AttributionConsent {
  return consentFromCategories(categoriesFromCookieConsentValue(readCookie(cookieHeader, CONSENT_COOKIE_NAME)));
}

function collectBrowserAttribution(consent: AttributionConsent): AttributionPayload | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY); } catch { stored = null; }
    const result = collectAttribution({
      href: window.location.href,
      referrer: document.referrer,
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

export function readBrowserAttribution(): AttributionPayload | undefined {
  return collectBrowserAttribution(currentConsentLevel());
}

/** Same as `readBrowserAttribution`, with consent settled first (the seller's consent system may still be answering). */
export async function readBrowserAttributionSettled(): Promise<AttributionPayload | undefined> {
  return collectBrowserAttribution(await settleConsentLevel());
}
