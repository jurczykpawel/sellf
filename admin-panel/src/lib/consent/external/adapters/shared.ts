/** Helpers for consent adapters: every foreign API call is guarded, an error means "unknown". */
import type { ConsentMapping } from '@/lib/consent/external/settings';
import type { ExternalConsent } from '@/lib/consent/categories';

export type ConsentWindow = Window & Record<string, unknown>;
export type Emit = (consent: ExternalConsent) => void;
export interface AdapterContext { mapping: ConsentMapping; cookieName?: string; trackstack?: boolean }
export interface ConsentAdapter {
  detect(w: ConsentWindow, ctx: AdapterContext): boolean;
  read(w: ConsentWindow, ctx: AdapterContext): ExternalConsent;
  /** Calls `emit` with the first decision and every change; returns the unsubscribe function. */
  subscribe(w: ConsentWindow, ctx: AdapterContext, emit: Emit): () => void;
  openPreferences?(w: ConsentWindow): boolean;
}

export function guard<T>(fn: () => T, fallback: T): T {
  try { return fn(); } catch { return fallback; }
}

/** Typed access to a global the consent system defines. */
export function global<T>(w: ConsentWindow, name: string): T | undefined {
  return w[name] as T | undefined;
}

/** Re-reads on DOM events and on a timer (cookie changes have no event); emits only changes. */
export function watch(w: ConsentWindow, read: () => ExternalConsent, emit: Emit, opts: { events?: string[]; target?: EventTarget; intervalMs?: number } = {}): () => void {
  let last = '';
  const check = () => {
    const next = guard(read, 'unknown' as ExternalConsent);
    const key = JSON.stringify(next);
    if (key !== last) { last = key; emit(next); }
  };
  const target = opts.target ?? w;
  for (const name of opts.events ?? []) target.addEventListener(name, check);
  const timer = opts.intervalMs ? w.setInterval(check, opts.intervalMs) : undefined;
  check();
  return () => {
    for (const name of opts.events ?? []) target.removeEventListener(name, check);
    if (timer !== undefined) w.clearInterval(timer);
  };
}
