/**
 * The "Consents" panel: what the seller types (code and comma-separated names) ⇄ `external_consent`.
 * The server validates the result again (`prepareExternalConsent`).
 *
 * @see docs/agents/features/consent-providers.md
 */
import type { AdapterId } from './adapter-ids';
import { externalConsentSchema, type ExternalConsentSettings } from './settings';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import { cookieDomainCovers } from './trackstack-config';
import { formatConsentSnippet, parseConsentSnippet, type SnippetErrorCode } from './snippet';

export interface ConsentDraft {
  adapter: 'auto' | AdapterId;
  /** Banner code; for TrackStack the JSON configuration block. */
  code: string;
  cookie: string;
  analytics: string;
  marketing: string;
  origins: string[];
}

export type DraftError = { code: SnippetErrorCode | 'trackstack_json' | 'trackstack_invalid' | 'trackstack_domain' | 'origins_limit'; value?: string };

export function draftFromSettings(stored: unknown): ConsentDraft {
  const parsed = externalConsentSchema.safeParse(stored);
  const s = parsed.success ? parsed.data : null;
  const adapter = s?.trackstack && s.adapter === 'auto' ? 'trackstack' : s?.adapter ?? 'auto';
  return {
    adapter,
    code: s?.trackstack ? JSON.stringify(s.trackstack, null, 2) : formatConsentSnippet(s?.snippet ?? []),
    cookie: s?.mapping?.cookie ?? '',
    analytics: s?.mapping?.analytics?.join(', ') ?? '',
    marketing: s?.mapping?.marketing?.join(', ') ?? '',
    origins: s?.origins ?? [],
  };
}

const names = (text: string) => text.split(',').map(v => v.trim()).filter(Boolean);

function trackstackConfig(code: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(code.trim().replace(/^<script\b[^>]*>/i, '').replace(/<\/script\s*>$/i, ''));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function defaultShopHost(): string | null {
  try { const origin = getCanonicalOriginOrNull(); return origin ? new URL(origin).hostname : null; } catch { return null; }
}

export function settingsFromDraft(draft: ConsentDraft, shopHost: string | null = defaultShopHost()): { value: ExternalConsentSettings; error: DraftError | null } {
  const mapping = {
    ...(draft.cookie.trim() ? { cookie: draft.cookie.trim() } : {}),
    ...(names(draft.analytics).length ? { analytics: names(draft.analytics) } : {}),
    ...(names(draft.marketing).length ? { marketing: names(draft.marketing) } : {}),
  };
  const value: ExternalConsentSettings = {
    adapter: draft.adapter,
    snippet: [],
    ...(Object.keys(mapping).length ? { mapping } : {}),
    ...(draft.origins.length ? { origins: draft.origins } : {}),
  };
  if (draft.adapter === 'trackstack') {
    const config = trackstackConfig(draft.code);
    if (!config) return { value, error: { code: 'trackstack_json' } };
    const built = { ...value, trackstack: config };
    const checked = externalConsentSchema.safeParse(built);
    if (!checked.success) {
      const issues = checked.error.issues;
      const issue = issues.find(i => i.path[0] === 'trackstack');
      if (issue) return { value: built, error: { code: 'trackstack_invalid', value: issue.message } };
      if (issues.some(i => i.path[0] === 'origins' && i.code === 'custom')) return { value: built, error: { code: 'origins_limit' } };
    } else {
      const domain = checked.data.trackstack?.cookie?.domain;
      if (domain && shopHost && !cookieDomainCovers(domain, shopHost)) return { value: built, error: { code: 'trackstack_domain', value: domain } };
    }
    return { value: built, error: null };
  }
  const parsed = parseConsentSnippet(draft.code);
  if (!parsed.ok) return { value, error: { code: parsed.code, value: parsed.value } };
  return { value: { ...value, snippet: parsed.scripts }, error: null };
}
