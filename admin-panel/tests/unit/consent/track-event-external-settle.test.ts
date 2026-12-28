// @vitest-environment happy-dom
/** An event fired before the seller's consent system has answered waits for the answer instead of being dropped. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setExternalConsentMode } from '@/lib/consent/browser';
import { startExternalConsent } from '@/lib/consent/external';
import { trackEvent } from '@/lib/tracking/client';
import { markTrackingStarted } from '@/lib/tracking/consent-ready';
import type { TrackingConfig } from '@/lib/tracking/types';

const w = window as unknown as Record<string, unknown>;
const config = { gtmEnabled: true, fbPixelEnabled: true, fbCAPIEnabled: false } as TrackingConfig;
const data = { transactionId: 't1', value: 29, currency: 'PLN', items: [{ item_id: 'p1', item_name: 'P', price: 29, quantity: 1 }] };
let stop: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  w.dataLayer = [];
  w.fbq = vi.fn();
  setExternalConsentMode(true);
  w.Cookiebot = { hasResponse: false, consent: { statistics: false, marketing: false } };
  stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, window);
  markTrackingStarted(); // what TrackingProvider does right after starting the adapter
});
afterEach(() => { stop?.(); setExternalConsentMode(false); vi.useRealTimers(); delete w.Cookiebot; delete w.dataLayer; delete w.fbq; });

describe('trackEvent with the seller\'s consent system', () => {
  it('sends the event when the decision arrives after the call', async () => {
    const pending = trackEvent('purchase', data, config, 'purchase_cs_1');
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: true } };
    window.dispatchEvent(new Event('CookiebotOnAccept'));
    await pending;
    expect((w.dataLayer as Array<{ event?: string }>).some(e => e.event === 'purchase')).toBe(true);
    expect(w.fbq).toHaveBeenCalledWith('track', 'Purchase', expect.anything(), { eventID: 'purchase_cs_1' });
  });

  it('drops the event when the system never answers (no consent)', async () => {
    const pending = trackEvent('purchase', data, config);
    await vi.advanceTimersByTimeAsync(3000);
    await pending;
    expect(w.dataLayer).toEqual([]);
    expect(w.fbq).not.toHaveBeenCalled();
  });
});
