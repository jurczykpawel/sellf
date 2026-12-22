// @vitest-environment happy-dom
/** The visit recorded on entry waits for the seller's consent system instead of storing "none" before it answers. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBrowserAttribution } from '@/lib/attribution/browser';
import { setExternalConsentMode } from '@/lib/consent/browser';
import { startExternalConsent } from '@/lib/consent/external';

const w = window as unknown as Record<string, unknown>;
const config = {
  consent_provider: 'external',
  external_consent: { adapter: 'cookiebot' as const, snippet: [{ src: 'https://cmp.example/c.js', attrs: { async: '' } }] },
};
const storage = new Map<string, string>();
let stop: (() => void) | null = null;

beforeEach(() => {
  storage.clear();
  Object.defineProperty(window, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); }, removeItem: (k: string) => { storage.delete(k); },
  } });
  setExternalConsentMode(false);
});
afterEach(() => { stop?.(); stop = null; setExternalConsentMode(false); delete w.Cookiebot; window.history.replaceState(null, '', '/'); });

describe('entry visit with a slow consent system', () => {
  it('stores the visit with the consent of the delayed answer', async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', '/?utm_source=facebook&utm_medium=paid_social');
    const pending = readBrowserAttribution(config);
    // TrackingProvider starts the adapter later, and the system answers later still.
    w.Cookiebot = { hasResponse: false, consent: { statistics: false, marketing: false } };
    stop = startExternalConsent(config.external_consent, window);
    await vi.advanceTimersByTimeAsync(500);
    expect(storage.size).toBe(0);
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: true } };
    window.dispatchEvent(new Event('CookiebotOnAccept'));
    await expect(pending).resolves.toMatchObject({ consent: 'marketing' });
    expect(storage.size).toBe(1);
    vi.useRealTimers();
  });
});
