/**
 * TrackStack site config (the JSON block of visitor-prefs.js), checked on save with the rules of
 * the vendor validator (`zt` / `Pt` in public/vendor/trackstack/visitor-prefs.js), plus one stricter
 * Sellf rule: `umami.websiteId` needs `umami.src` (the vendor would default to TrackStack's own Umami).
 *
 * @see docs/agents/features/consent-providers.md
 */
import { z } from 'zod';

const TOOLS = ['ga4', 'meta-pixel', 'tiktok-pixel'];
const SLUG = /^[a-z0-9_]+$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function isHttps(value: unknown): boolean {
  try { return typeof value === 'string' && new URL(value).protocol === 'https:'; } catch { return false; }
}

/** True when a cookie on `domain` is sent to `host`. */
export function cookieDomainCovers(domain: string, host: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export const trackstackConfigSchema = z.looseObject({
  sourceBrand: z.string().optional(),
  gtmId: z.string().optional(),
  gtmPath: z.string().optional(),
  tools: z.array(z.string()).optional(),
  sgtmOrigins: z.array(z.string()).optional(),
  umami: z.looseObject({ websiteId: z.string().optional(), src: z.string().optional() }).optional(),
  cookie: z.looseObject({
    name: z.string().optional(), storageKey: z.string().optional(), domain: z.string().optional(),
    days: z.number().optional(),
  }).optional(),
  revision: z.number().optional(),
  policyHref: z.string().optional(),
  translations: z.record(z.string(), z.looseObject({ consentModal: z.unknown(), preferencesModal: z.unknown() })).optional(),
}).superRefine((c, ctx) => {
  const tools = c.tools ?? [];
  const realGtm = Boolean(c.gtmId) && !/^GTM-X+$/.test(c.gtmId as string);
  const rules: [boolean, string, string][] = [
    [c.sourceBrand === undefined || SLUG.test(c.sourceBrand), 'sourceBrand', 'sourceBrand: lowercase letters, digits or _'],
    [tools.every(t => TOOLS.includes(t)), 'tools', `tools: only ${TOOLS.join(', ')} (unknown: ${tools.filter(t => !TOOLS.includes(t)).join(', ')})`],
    [!c.gtmId || !realGtm || /^GTM-[A-Z0-9]+$/.test(c.gtmId), 'gtmId', 'gtmId: GTM-XXXXXXX'],
    [!realGtm || tools.length > 0, 'tools', `tools: ${c.gtmId} is set but tools is empty; declare what the container loads (${TOOLS.join(', ')})`],
    [!c.gtmPath || /^\/(?:[A-Za-z0-9_-]+\/)+$/.test(c.gtmPath), 'gtmPath', `gtmPath: ${c.gtmPath} is not a directory on the page host such as /r9b5/`],
    [(c.sgtmOrigins ?? []).every(isHttps), 'sgtmOrigins', 'sgtmOrigins: https URLs'],
    [!c.umami?.websiteId || UUID.test(c.umami.websiteId), 'umami', 'umami.websiteId: UUID'],
    [!c.umami?.src || /^https:\/\/[^/]+\//.test(c.umami.src), 'umami', 'umami.src: https URL of script.js'],
    [!c.umami?.websiteId || Boolean(c.umami.src), 'umami', 'umami.src: required with umami.websiteId'],
    [!c.cookie?.name || SLUG.test(c.cookie.name), 'cookie', 'cookie.name: lowercase letters, digits or _'],
    [!c.cookie?.storageKey || SLUG.test(c.cookie.storageKey), 'cookie', 'cookie.storageKey: lowercase letters, digits or _'],
    [!c.cookie?.domain || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]+$/.test(c.cookie.domain), 'cookie', 'cookie.domain: registrable domain without leading dot'],
    [c.cookie?.days === undefined || (Number.isInteger(c.cookie.days) && c.cookie.days > 0), 'cookie', 'cookie.days: integer > 0'],
    [c.revision === undefined || (Number.isInteger(c.revision) && c.revision >= 0), 'revision', 'revision: integer >= 0'],
    [!c.translations || (Object.keys(c.translations).length > 0 && Object.values(c.translations).every(t => t.consentModal && t.preferencesModal)),
      'translations', 'translations: at least one language with consentModal and preferencesModal'],
    [!realGtm || tools.length === 0 || Boolean(c.translations) || Boolean(c.policyHref), 'policyHref', 'policyHref: the privacy policy link, required unless translations bring their own'],
  ];
  for (const [ok, path, message] of rules) if (!ok) ctx.addIssue({ code: 'custom', path: [path], message });
});
export type TrackstackConfig = z.infer<typeof trackstackConfigSchema>;
