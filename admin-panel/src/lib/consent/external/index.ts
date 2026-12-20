/**
 * One reading of the seller's consent system in the browser. One adapter is active per page (the
 * chosen one, or the first that `detect()` finds in DETECTION_ORDER); results are never mixed.
 * No signal = no consent: `'unknown'` counts as `none`, and a later decision still arrives.
 *
 * @see docs/agents/features/consent-providers.md
 */
import type { ExternalConsent } from '@/lib/consent/categories';
import { DETECTION_ORDER, type AdapterId } from './adapter-ids';
import type { ExternalConsentSettings } from './settings';
import { guard, type AdapterContext, type ConsentAdapter, type ConsentWindow } from './adapters/shared';
import { trackstack } from './adapters/trackstack';
import { vanilla } from './adapters/vanilla';
import { cookiebot } from './adapters/cookiebot';
import { cookieyes } from './adapters/cookieyes';
import { onetrust } from './adapters/onetrust';
import { didomi } from './adapters/didomi';
import { tcf } from './adapters/tcf';
import { gcm } from './adapters/gcm';
import { klaro } from './adapters/klaro';
import { custom } from './adapters/custom';

export const ADAPTERS: Record<AdapterId, ConsentAdapter> = { trackstack, vanilla, cookiebot, cookieyes, onetrust, didomi, tcf, gcm, klaro, custom };
const DETECT_INTERVAL_MS = 100;
const DETECT_GIVE_UP_MS = 10_000;

let consent: ExternalConsent = 'unknown';
let activeId: AdapterId | null = null;
let activeWindow: ConsentWindow | null = null;
const listeners = new Set<(c: ExternalConsent) => void>();
let startedAt: number | null = null;
let stopCurrent: (() => void) | null = null;

function contextFor(settings: ExternalConsentSettings): AdapterContext {
  const cookie = settings.trackstack?.cookie as { name?: unknown } | undefined;
  return { mapping: settings.mapping ?? {}, trackstack: Boolean(settings.trackstack), cookieName: typeof cookie?.name === 'string' ? cookie.name : undefined };
}

function set(next: ExternalConsent) {
  if (JSON.stringify(next) === JSON.stringify(consent)) return;
  consent = next;
  for (const listener of [...listeners]) guard(() => listener(next), undefined);
}

/** Starts reading the seller's consent system; returns the stop function. Calling it again restarts. */
export function startExternalConsent(settings: ExternalConsentSettings, w: Window = window): () => void {
  stopCurrent?.();
  consent = 'unknown';
  startedAt = Date.now();
  activeId = null;
  activeWindow = w as ConsentWindow;
  const page = w as ConsentWindow;
  const ctx = contextFor(settings);
  const candidates: readonly AdapterId[] = settings.adapter === 'auto' ? DETECTION_ORDER : [settings.adapter];
  let unsubscribe: (() => void) | null = null;
  const attempt = () => {
    const id = candidates.find(candidate => guard(() => ADAPTERS[candidate].detect(page, ctx), false));
    if (!id) return false;
    activeId = id;
    set(guard(() => ADAPTERS[id].read(page, ctx), 'unknown'));
    unsubscribe = guard(() => ADAPTERS[id].subscribe(page, ctx, set), null);
    return true;
  };
  // The consent system may load after Sellf: keep looking until it appears, for 10 s at most.
  const timer = attempt() ? undefined : w.setInterval(() => {
    if (attempt() || Date.now() - (startedAt ?? 0) >= DETECT_GIVE_UP_MS) w.clearInterval(timer);
  }, DETECT_INTERVAL_MS);
  const stop = () => { if (timer !== undefined) w.clearInterval(timer); unsubscribe?.(); if (stopCurrent === stop) stopCurrent = null; };
  stopCurrent = stop;
  return stop;
}

export function readExternalConsent(): ExternalConsent { return consent; }
export function activeExternalAdapter(): AdapterId | null { return activeId; }

/** Called with the first decision and every change; when a decision is already known, at once. */
export function onExternalConsent(cb: (c: ExternalConsent) => void): () => void {
  listeners.add(cb);
  if (consent !== 'unknown') guard(() => cb(consent), undefined);
  return () => { listeners.delete(cb); };
}

/** Waits until the consent system answers, at most until `timeoutMs` after the start of reading; then the last known state. */
export function settleExternalConsent(timeoutMs = 3000): Promise<ExternalConsent> {
  if (consent !== 'unknown') return Promise.resolve(consent);
  // The limit counts from the start of reading, so later orders do not wait again.
  const remaining = startedAt === null ? timeoutMs : startedAt + timeoutMs - Date.now();
  if (remaining <= 0) return Promise.resolve(consent);
  return new Promise(resolve => {
    const done = (c: ExternalConsent) => { clearTimeout(timer); off(); resolve(c); };
    const timer = setTimeout(() => done(consent), remaining);
    const off = onExternalConsent(c => { if (c !== 'unknown') done(c); });
  });
}

/** Opens the consent system's preferences; false when it has no known function (its own button remains). */
export function openExternalPreferences(): boolean {
  if (!activeId || !activeWindow) return false;
  const open = ADAPTERS[activeId].openPreferences;
  return open ? guard(() => open(activeWindow as ConsentWindow), false) : false;
}

export function hasExternalPreferences(): boolean {
  return Boolean(activeId && ADAPTERS[activeId].openPreferences);
}
