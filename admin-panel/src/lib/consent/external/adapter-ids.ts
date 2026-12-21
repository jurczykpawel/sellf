/**
 * Adapter ids, detection order and script-host detection: the part of the settings that needs no zod, so
 * the browser bundle for the seller's page (`embed-entry.ts`) stays small. `settings.ts` re-exports it.
 *
 * @see docs/agents/features/consent-providers.md
 */
import type { ExternalConsentSettings, SnippetScript } from './settings';

export const ADAPTER_IDS = ['trackstack', 'vanilla', 'cookiebot', 'cookieyes', 'onetrust', 'didomi', 'tcf', 'gcm', 'klaro', 'custom'] as const;
export type AdapterId = typeof ADAPTER_IDS[number];
/** Browser detection order for `adapter: 'auto'`: own APIs before TCF, Consent Mode last (a bare default looks like a decision). */
export const DETECTION_ORDER: readonly AdapterId[] = ['trackstack', 'cookiebot', 'cookieyes', 'onetrust', 'klaro', 'didomi', 'tcf', 'gcm', 'custom', 'vanilla'];

/** Script hosts that identify a consent system (detection on save, CSP origins). Unverified ones are marked in the docs. */
export const ADAPTER_SCRIPT_HOSTS: Partial<Record<AdapterId, readonly string[]>> = {
  cookiebot: ['consent.cookiebot.com', 'consentcdn.cookiebot.com', 'consent.cookiebot.eu', 'consentcdn.cookiebot.eu'],
  cookieyes: ['cdn-cookieyes.com', 'cdn.cookieyes.com', 'log.cookieyes.com'],
  onetrust: ['cdn.cookielaw.org', 'geolocation.onetrust.com', 'cookie-cdn.cookiepro.com'],
  didomi: ['sdk.privacy-center.org', 'api.privacy-center.org'],
  klaro: ['cdn.kiprotect.com'],
};

/** Consent system named by the pasted code (script hosts), or null when none is recognized. */
export function detectAdapterFromSnippet(snippet: readonly SnippetScript[]): AdapterId | null {
  for (const script of snippet) {
    const host = script.src ? new URL(script.src).hostname : '';
    for (const [id, hosts] of Object.entries(ADAPTER_SCRIPT_HOSTS)) {
      if (hosts?.some(h => host === h || host.endsWith(`.${h}`))) return id as AdapterId;
    }
    if (/cookieconsent/i.test(script.src ?? '')) return 'vanilla';
    if (/__tcfapi/.test(script.inline ?? '')) return 'tcf';
  }
  return null;
}

/** The adapter the server can rely on: the chosen one, TrackStack when configured, else the one the code names. */
export function resolveConfiguredAdapter(settings: ExternalConsentSettings): AdapterId | null {
  if (settings.adapter !== 'auto') return settings.adapter;
  if (settings.trackstack) return 'trackstack';
  return detectAdapterFromSnippet(settings.snippet);
}
