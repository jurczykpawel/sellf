/**
 * Settings of the "Banner from your site" mode (`integrations_config.external_consent`), shared by
 * the server (validation, CSP, trusted cookie) and the browser (adapters). No browser APIs here.
 *
 * @see docs/agents/features/consent-providers.md
 */
import { z } from 'zod';
import { ADAPTER_IDS } from './adapter-ids';
import { trackstackConfigSchema } from './trackstack-config';

export { ADAPTER_IDS, DETECTION_ORDER, ADAPTER_SCRIPT_HOSTS, detectAdapterFromSnippet, resolveConfiguredAdapter, type AdapterId } from './adapter-ids';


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

const BARE_ORIGIN = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/;
/** A bare https origin: what the panel adds when the browser blocked an address the banner needs. */
const origin = z.string().max(253).regex(BARE_ORIGIN, 'an https:// origin without a path');

/**
 * The origin of an https address as it may stand in the CSP header, or null. A URL parser accepts
 * `;`, `,` and `*` in a host name; in the header they would start another directive or a wildcard.
 */
export function cspOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const { origin: found } = new URL(value);
    return BARE_ORIGIN.test(found) ? found : null;
  } catch {
    return null;
  }
}

/** Settings as saved and as rendered: the TrackStack config is checked with the rules of visitor-prefs.js. */
export const externalConsentFields = z.object({
  adapter: z.enum(['auto', ...ADAPTER_IDS]),
  snippet: z.array(snippetScriptSchema).max(5),
  mapping: consentMappingSchema.optional(),
  /** Extra CSP sources for the banner. */
  origins: z.array(origin).max(10).optional(),
  /** TrackStack site config (the JSON block of visitor-prefs); Sellf serves visitor-prefs.js itself. */
  trackstack: trackstackConfigSchema.optional(),
}).strict();

/** The fields alone (OpenAPI extends them); the address limit below applies to every save and render. */
export const externalConsentSchema = externalConsentFields.superRefine((value, ctx) => {
  const ts = value.trackstack;
  const total = (value.origins?.length ?? 0) + (ts?.sgtmOrigins?.length ?? 0) + (ts?.umami?.src ? 1 : 0);
  if (total > 10) ctx.addIssue({ code: 'custom', path: ['origins'], message: 'origins, sGTM servers and the Umami server together are limited to 10 addresses' });
});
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

/** Footer link name (`landing.footer.*`): a seller's banner refers to it as "Cookie settings". */
export function cookieLinkKey(config: ConsentModeConfig | null | undefined): 'cookieSettings' | 'cookiePreferences' {
  return externalSettings(config) ? 'cookieSettings' : 'cookiePreferences';
}
