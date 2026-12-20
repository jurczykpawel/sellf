/**
 * Settings of the "Banner from your site" mode (`integrations_config.external_consent`), shared by
 * the server (validation, CSP, trusted cookie) and the browser (adapters). No browser APIs here.
 *
 * @see docs/agents/features/consent-providers.md
 */
import { z } from 'zod';

export const ADAPTER_IDS = ['trackstack', 'vanilla', 'cookiebot', 'cookieyes', 'onetrust', 'didomi', 'tcf', 'gcm', 'klaro', 'custom'] as const;
export type AdapterId = typeof ADAPTER_IDS[number];
/** Browser detection order for `adapter: 'auto'`: own APIs before TCF, Consent Mode last (a bare default looks like a decision). */
export const DETECTION_ORDER: readonly AdapterId[] = ['trackstack', 'cookiebot', 'cookieyes', 'onetrust', 'klaro', 'didomi', 'tcf', 'gcm', 'custom', 'vanilla'];

export interface SnippetScript { src?: string; attrs: Record<string, string>; inline?: string }

const token = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.:\-]+$/);
export const consentMappingSchema = z.object({
  /** Cookie name (vanilla, Klaro, custom). */
  cookie: z.string().trim().regex(/^[A-Za-z0-9_\-]{1,64}$/).optional(),
  /** Per adapter: OneTrust group ids, Klaro services, Didomi vendor id, text in the custom cookie meaning consent. */
  analytics: z.array(token).max(10).optional(),
  marketing: z.array(token).max(10).optional(),
}).strict();
export type ConsentMapping = z.infer<typeof consentMappingSchema>;

export const snippetScriptSchema = z.object({
  src: z.string().url().max(2048).refine(v => v.startsWith('https://'), 'https only').optional(),
  attrs: z.record(z.string().regex(/^(?:id|type|async|defer|crossorigin|referrerpolicy|charset|data-[a-z0-9_\-]+)$/), z.string().max(500)),
  inline: z.string().max(8192).optional(),
}).strict().refine(s => Boolean(s.src) !== Boolean(s.inline), 'a script has either src or inline code');

export const externalConsentSchema = z.object({
  adapter: z.enum(['auto', ...ADAPTER_IDS]),
  snippet: z.array(snippetScriptSchema).max(5),
  /** TrackStack site config (the JSON block of visitor-prefs); Sellf serves visitor-prefs.js itself. */
  trackstack: z.record(z.string(), z.unknown()).optional(),
  mapping: consentMappingSchema.optional(),
}).strict();
export type ExternalConsentSettings = z.infer<typeof externalConsentSchema>;

export type ConsentProvider = 'sellf' | 'external';
export interface ConsentModeConfig {
  consent_provider?: ConsentProvider | string | null;
  external_consent?: unknown;
}

/** Parsed settings when the shop runs in external mode; null for the Sellf banner or broken settings. */
export function externalSettings(config: ConsentModeConfig | null | undefined): ExternalConsentSettings | null {
  if (config?.consent_provider !== 'external') return null;
  const parsed = externalConsentSchema.safeParse(config.external_consent);
  return parsed.success ? parsed.data : null;
}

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
