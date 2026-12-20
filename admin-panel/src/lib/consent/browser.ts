/**
 * Current consent in the browser, for both modes: the Sellf banner cookie, or the seller's consent
 * system read by the external adapters. TrackingProvider switches the mode at startup.
 */
import { CONSENT_COOKIE_NAME } from '@/lib/constants';
import { categoriesFromCookieConsentValue, consentFromCategories, NO_CONSENT, readCookie, type ConsentCategories, type ConsentLevel } from '@/lib/consent/categories';
import { readExternalConsent, settleExternalConsent } from '@/lib/consent/external';

let external = false;

export function setExternalConsentMode(on: boolean): void { external = on; }
export function isExternalConsentMode(): boolean { return external; }

export function currentConsentCategories(): ConsentCategories {
  if (external) {
    const c = readExternalConsent();
    return c === 'unknown' ? NO_CONSENT : c;
  }
  if (typeof document === 'undefined') return NO_CONSENT;
  return categoriesFromCookieConsentValue(readCookie(document.cookie, CONSENT_COOKIE_NAME)) ?? NO_CONSENT;
}

export function currentConsentLevel(): ConsentLevel {
  return consentFromCategories(currentConsentCategories());
}

/** Level at the moment of an order: the seller's consent system gets up to 3 s to answer (then `none`). */
export async function settleConsentLevel(): Promise<ConsentLevel> {
  if (external) return consentFromCategories(await settleExternalConsent());
  return currentConsentLevel();
}
