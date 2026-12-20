/**
 * What the shop puts on its public pages in "Banner from your site" mode: the seller's banner
 * code as the first scripts of `<head>`, and the CSP sources that code needs. No browser APIs
 * and no `server-only`: `proxy.ts` imports this too.
 *
 * @see docs/agents/features/consent-providers.md
 */
import { isAdminTrackingPath } from '@/lib/tracking/should-track';
import { ADAPTER_SCRIPT_HOSTS, externalSettings, resolveConfiguredAdapter, type ConsentModeConfig, type SnippetScript } from './settings';

/** TrackStack's visitor-prefs.js, served by Sellf itself. */
export const TRACKSTACK_SCRIPT_PATH = '/vendor/trackstack/visitor-prefs.js';
const DEFAULT_SGTM_ORIGINS = ['https://t.techskills.academy'];

/** JSON that cannot close the surrounding `<script>` element. */
function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/** Banner scripts for `<head>`: none for the Sellf banner, broken settings and the admin panel. */
export function consentHeadScripts(config: ConsentModeConfig | null | undefined, pathname: string): SnippetScript[] {
  const settings = externalSettings(config);
  if (!settings || isAdminTrackingPath(pathname)) return [];
  const scripts: SnippetScript[] = [];
  if (settings.trackstack) {
    const site = { ...settings.trackstack };
    delete site.gtmPath;
    scripts.push({ attrs: { type: 'application/json', id: 'visitor-prefs-config' }, inline: safeJson(site) });
    scripts.push({ src: TRACKSTACK_SCRIPT_PATH, attrs: {} });
  }
  return [...scripts, ...settings.snippet];
}

export interface ExternalCspSources { connect: string[]; frame: string[]; style: string[]; font: string[]; img: string[] }

function httpsOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

/** Origins the banner code and the TrackStack tools talk to; empty for the Sellf banner. */
export function externalConsentCspSources(config: ConsentModeConfig | null | undefined): ExternalCspSources {
  const out: ExternalCspSources = { connect: [], frame: [], style: [], font: [], img: [] };
  const settings = externalSettings(config);
  if (!settings) return out;
  const add = (origin: string | null, ...directives: (keyof ExternalCspSources)[]) => {
    if (!origin) return;
    for (const d of directives) if (!out[d].includes(origin)) out[d].push(origin);
  };
  const all = ['connect', 'frame', 'style', 'font', 'img'] as const;

  for (const script of settings.snippet) add(httpsOrigin(script.src), ...all);
  for (const origin of settings.origins ?? []) add(origin, ...all);
  const adapter = resolveConfiguredAdapter(settings);
  for (const host of (adapter && ADAPTER_SCRIPT_HOSTS[adapter]) || []) add(`https://${host}`, ...all);

  const ts = settings.trackstack;
  if (ts) {
    const tools = Array.isArray(ts.tools) ? ts.tools.filter((t): t is string => typeof t === 'string') : [];
    const sgtm = (Array.isArray(ts.sgtmOrigins) ? ts.sgtmOrigins : DEFAULT_SGTM_ORIGINS)
      .map(httpsOrigin).filter((o): o is string => o !== null);
    if (tools.length) {
      add('https://www.googletagmanager.com', 'connect', 'img');
      for (const origin of sgtm) add(origin, 'connect', 'img', 'frame');
    }
    if (tools.includes('ga4') && !sgtm.length) {
      add('https://*.google-analytics.com', 'connect', 'img');
      add('https://*.analytics.google.com', 'connect');
    }
    if (tools.includes('meta-pixel')) add('https://www.facebook.com', 'connect', 'img');
    const umami = ts.umami as { src?: unknown } | undefined;
    if (umami) add(httpsOrigin(umami.src), 'connect');
  }
  return out;
}

/** Checkout and payment-status pages, with or without the locale prefix. */
export function isPaymentPath(pathname: string): boolean {
  const path = pathname.replace(/^\/(en|pl)(?=\/|$)/, '');
  return /^\/checkout(\/|$)/.test(path) || /\/payment-status\/?$/.test(path);
}
