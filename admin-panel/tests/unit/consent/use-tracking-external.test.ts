// @vitest-environment happy-dom
/**
 * Page components fire their first events (view_item, purchase on the status page) in effects that run
 * before TrackingProvider starts the seller's consent system. The hook must already treat the shop as
 * "banner from your site" then, and wait for the answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { TrackingConfigProvider } from '@/components/providers/tracking-config-provider';
import { setExternalConsentMode } from '@/lib/consent/browser';
import { startExternalConsent } from '@/lib/consent/external';
import { useTracking } from '@/hooks/useTracking';
import type { TrackingConfigFromDB } from '@/lib/tracking/types';

const w = window as unknown as Record<string, unknown>;
const config: TrackingConfigFromDB = {
  gtm_container_id: 'GTM-TEST', facebook_pixel_id: '123', consent_provider: 'external',
  external_consent: { adapter: 'cookiebot', snippet: [{ src: 'https://cmp.example/c.js', attrs: { async: '' } }] },
};
const data = { transactionId: 't1', value: 29, currency: 'PLN', items: [{ item_id: 'p1', item_name: 'P', price: 29, quantity: 1 }] };
const wrapper = ({ children }: { children: ReactNode }) => createElement(TrackingConfigProvider, { config }, children);
let stop: (() => void) | null = null;

beforeEach(() => { w.dataLayer = []; w.fbq = vi.fn(); setExternalConsentMode(false); });
afterEach(() => { stop?.(); stop = null; setExternalConsentMode(false); delete w.Cookiebot; delete w.dataLayer; delete w.fbq; });

describe('useTracking before the consent system is started', () => {
  it('waits for the decision instead of reading the Sellf banner cookie', async () => {
    const { result } = renderHook(() => useTracking(), { wrapper });
    const pending = result.current.track('purchase', data, 'purchase_cs_1');
    // TrackingProvider's effect runs later: it starts the adapter, which then reports the stored decision.
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: true } };
    stop = startExternalConsent(config.external_consent as Parameters<typeof startExternalConsent>[0], window);
    await pending;
    expect((w.dataLayer as Array<{ event?: string }>).some(e => e.event === 'purchase')).toBe(true);
    expect(w.fbq).toHaveBeenCalledWith('track', 'Purchase', expect.anything(), { eventID: 'purchase_cs_1' });
  });
});
