// @vitest-environment happy-dom
/**
 * Page components fire their first events (view_item, purchase on the status page) in effects that run
 * before TrackingProvider starts the seller's consent system. The hook must already treat the shop as
 * "banner from your site" then, and wait for the answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { TrackingConfigProvider } from '@/components/providers/tracking-config-provider';
import { setExternalConsentMode } from '@/lib/consent/browser';
import TrackingProvider from '@/components/TrackingProvider';
import { useTracking } from '@/hooks/useTracking';
import type { TrackingConfigFromDB } from '@/lib/tracking/types';

vi.mock('next/navigation', () => ({ usePathname: () => '/pl/p/x' }));

const w = window as unknown as Record<string, unknown>;
const config: TrackingConfigFromDB = {
  gtm_container_id: 'GTM-TEST', facebook_pixel_id: '123', consent_provider: 'external',
  external_consent: { adapter: 'cookiebot', snippet: [{ src: 'https://cmp.example/c.js', attrs: { async: '' } }] },
};
const data = { transactionId: 't1', value: 29, currency: 'PLN', items: [{ item_id: 'p1', item_name: 'P', price: 29, quantity: 1 }] };
const wrapper = ({ children }: { children: ReactNode }) => createElement(TrackingConfigProvider, { config }, children);

beforeEach(() => { w.dataLayer = []; w.fbq = vi.fn(); setExternalConsentMode(false); });
afterEach(() => { cleanup(); setExternalConsentMode(false); delete w.Cookiebot; delete w.dataLayer; delete w.fbq; });

describe('useTracking before the consent system is started', () => {
  it('waits for the decision instead of reading the Sellf banner cookie', async () => {
    const { result } = renderHook(() => useTracking(), { wrapper });
    const pending = result.current.track('purchase', data, 'purchase_cs_1');
    // TrackingProvider mounts later: it starts the adapter, which then reports the stored decision.
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: true } };
    render(createElement(TrackingProvider, { config }));
    await pending;
    expect((w.dataLayer as Array<{ event?: string }>).some(e => e.event === 'purchase')).toBe(true);
    expect(w.fbq).toHaveBeenCalledWith('track', 'Purchase', expect.anything(), { eventID: 'purchase_cs_1' });
  });
});
