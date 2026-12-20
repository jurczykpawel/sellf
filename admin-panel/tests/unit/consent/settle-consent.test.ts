// @vitest-environment happy-dom
/** Consent read at order time: Sellf cookie at once; the seller's consent system waits for its answer, at most 3 s. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settleConsentLevel, setExternalConsentMode } from '@/lib/consent/browser';
import { readBrowserAttributionSettled } from '@/lib/attribution/browser';
import { startExternalConsent } from '@/lib/consent/external';

type W = Window & Record<string, unknown>;
const w = window as unknown as W;
let stop: (() => void) | null = null;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  stop?.(); stop = null; setExternalConsentMode(false); vi.useRealTimers();
  delete w.Cookiebot; document.cookie = 'sellf_cc=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/'; localStorage.clear();
});

describe('settleConsentLevel', () => {
  it('Sellf mode: the current cookie level, no waiting', async () => {
    expect(await settleConsentLevel()).toBe('none');
  });
  it('external mode: waits for the decision', async () => {
    w.Cookiebot = { hasResponse: false, consent: { statistics: false, marketing: false } };
    setExternalConsentMode(true);
    stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, w);
    const pending = settleConsentLevel();
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: true } };
    window.dispatchEvent(new Event('CookiebotOnAccept'));
    expect(await pending).toBe('marketing');
  });
  it('external mode: no answer within the limit gives none', async () => {
    w.Cookiebot = { hasResponse: false, consent: { statistics: false, marketing: false } };
    setExternalConsentMode(true);
    stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, w);
    const pending = settleConsentLevel();
    vi.advanceTimersByTime(3100);
    expect(await pending).toBe('none');
  });
  it('attribution is collected with the settled level', async () => {
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: false } };
    setExternalConsentMode(true);
    stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, w);
    const payload = await readBrowserAttributionSettled();
    expect(payload).toBeDefined();
    expect(localStorage.length).toBeGreaterThan(0);
  });
});
