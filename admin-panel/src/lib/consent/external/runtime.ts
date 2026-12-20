/**
 * Browser runtime of "Banner from your site": reads the seller's consent system, loads GTM / Pixel
 * after consent and withdraws them when consent is taken back. No React; TrackingProvider supplies
 * the loaders. With TrackStack configured, TrackStack loads GTM itself and Sellf loads nothing.
 *
 * @see docs/agents/features/consent-providers.md
 */
import type { ExternalConsent } from '@/lib/consent/categories';
import { setExternalConsentMode } from '@/lib/consent/browser';
import { onExternalConsent, startExternalConsent } from './index';
import type { ExternalConsentSettings } from './settings';

export interface ExternalTrackingOptions {
  settings: ExternalConsentSettings;
  loadGtm?: () => void;
  loadPixel?: () => void;
  /** Payment pages are never reloaded: the buyer would lose the form. */
  isPaymentPage: boolean | (() => boolean);
  w?: Window;
}

/** `<html data-sellf-consent>`: the decision Sellf acted on (unknown, none, analytics, marketing, all). */
function markDecision(w: Window, c: ExternalConsent | null): void {
  const root = w.document.documentElement;
  if (c === null) { delete root.dataset.sellfConsent; return; }
  root.dataset.sellfConsent = c === 'unknown' ? 'unknown'
    : c.analytics && c.marketing ? 'all' : c.analytics ? 'analytics' : c.marketing ? 'marketing' : 'none';
}

export function startExternalTracking({ settings, loadGtm, loadPixel, isPaymentPage, w = window }: ExternalTrackingOptions): () => void {
  setExternalConsentMode(true);
  const stopAdapter = startExternalConsent(settings, w);
  const selfLoading = !settings.trackstack;
  let loadedGtm = false;
  let loadedPixel = false;
  let previous: { analytics: boolean; marketing: boolean } = { analytics: false, marketing: false };
  markDecision(w, 'unknown');

  const off = onExternalConsent((c: ExternalConsent) => {
    const next = c === 'unknown' ? { analytics: false, marketing: false } : c;
    const withdrawn = (previous.analytics && !next.analytics) || (previous.marketing && !next.marketing);
    previous = next;
    if (withdrawn) {
      if (loadedGtm || loadedPixel) {
        const fbq = (w as unknown as { fbq?: unknown }).fbq;
        if (typeof fbq === 'function') (fbq as (...a: unknown[]) => void)('consent', 'revoke');
        if (!(typeof isPaymentPage === 'function' ? isPaymentPage() : isPaymentPage)) w.location.reload();
      }
      markDecision(w, c);
      return;
    }
    if (selfLoading) {
      if (next.analytics && !loadedGtm && loadGtm) { loadedGtm = true; loadGtm(); }
      if (next.marketing && !loadedPixel && loadPixel) { loadedPixel = true; loadPixel(); }
    }
    markDecision(w, c);
  });

  return () => { off(); stopAdapter(); setExternalConsentMode(false); markDecision(w, null); };
}
