/**
 * Google Consent Mode traces in `dataLayer` (`['consent','default'|'update',{...}]`, the last one wins). A bare default is no
 * decision. A consent system that sets consent through a GTM template leaves no trace: it cannot be read here.
 */
import type { ExternalConsent } from '@/lib/consent/categories';
import { global, guard, watch, type ConsentAdapter } from './shared';

type ConsentState = Record<string, string>;
const consentEntries = (layer: unknown[]) => layer
  .map(entry => (entry && typeof entry === 'object' && 'length' in entry ? Array.from(entry as ArrayLike<unknown>) : null))
  .filter((args): args is unknown[] => !!args && args[0] === 'consent' && (args[1] === 'default' || args[1] === 'update') && typeof args[2] === 'object');

export function consentFromDataLayer(layer: unknown): ExternalConsent {
  if (!Array.isArray(layer)) return 'unknown';
  const entries = consentEntries(layer);
  if (!entries.some(args => args[1] === 'update')) return 'unknown';
  const state: ConsentState = Object.assign({}, ...entries.map(args => args[2] as ConsentState));
  return { analytics: state.analytics_storage === 'granted', marketing: state.ad_storage === 'granted' && state.ad_user_data === 'granted' };
}

export const gcm: ConsentAdapter = {
  detect: (w) => guard(() => consentEntries(global<unknown[]>(w, 'dataLayer') ?? []).length > 0, false),
  read: (w) => consentFromDataLayer(global(w, 'dataLayer')),
  // GTM replaces dataLayer.push, so wrapping it is fragile: poll instead.
  subscribe: (w, ctx, emit) => watch(w, () => gcm.read(w, ctx), emit, { intervalMs: 500 }),
};
