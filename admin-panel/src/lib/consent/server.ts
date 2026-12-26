/**
 * Server side of the consent decision: the consent cookie the server can read wins over what the
 * browser declares (Sellf banner cookie, or the external system's cookie when it has one).
 */
import { CONSENT_COOKIE_NAME } from '@/lib/constants';
import { categoriesFromCookieConsentValue, consentFromCategories, isConsentLevel, readCookie, type ConsentLevel } from '@/lib/consent/categories';
import { readServerConsentCookie } from '@/lib/consent/external/server-cookies';
import { externalSettings, type ConsentModeConfig } from '@/lib/consent/external/settings';

/** Consent level from a cookie the server trusts, or null when there is none to read. */
export function trustedRequestConsent(config: ConsentModeConfig | null | undefined, cookieHeader: string | null): ConsentLevel | null {
  if (config?.consent_provider === 'external') {
    const settings = externalSettings(config);
    const categories = settings ? readServerConsentCookie(settings, cookieHeader) : null;
    return categories ? consentFromCategories(categories) : null;
  }
  const categories = categoriesFromCookieConsentValue(readCookie(cookieHeader, CONSENT_COOKIE_NAME));
  return categories ? consentFromCategories(categories) : null;
}

/**
 * Trusted cookie first. The page's declaration counts only with the seller's consent system: the Sellf
 * banner always leaves its cookie, so without one there is no consent.
 */
export function resolveRequestConsent(config: ConsentModeConfig | null | undefined, cookieHeader: string | null, declared: unknown): ConsentLevel {
  return trustedRequestConsent(config, cookieHeader)
    ?? (config?.consent_provider === 'external' && isConsentLevel(declared) ? declared : 'none');
}
