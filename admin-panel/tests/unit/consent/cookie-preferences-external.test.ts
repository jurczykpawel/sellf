// @vitest-environment happy-dom
/** "Cookie preferences" in the footer in external mode: appears only when the seller's system has an open function. */
import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CookiePreferences from '@/components/CookiePreferences';
import { TrackingConfigProvider } from '@/components/providers/tracking-config-provider';
import { setExternalConsentMode } from '@/lib/consent/browser';
import { startExternalConsent } from '@/lib/consent/external';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/checkout/x' }));
const w = window as unknown as Record<string, unknown>;
const config = { consent_provider: 'external', external_consent: { adapter: 'cookiebot', snippet: [] }, cookie_consent_enabled: false } as never;
let stop: (() => void) | null = null;
const renderIt = (locale = 'en', shopConfig = config) => render(createElement(TrackingConfigProvider, { config: shopConfig }, createElement(CookiePreferences, { locale })));

beforeEach(() => { vi.useFakeTimers(); setExternalConsentMode(true); });
afterEach(() => { cleanup(); stop?.(); stop = null; setExternalConsentMode(false); delete w.Cookiebot; delete w.dataLayer; vi.useRealTimers(); });

describe('CookiePreferences in external mode', () => {
  it('button opens the consent system preferences', async () => {
    const renew = vi.fn();
    w.Cookiebot = { hasResponse: true, consent: { statistics: false, marketing: false }, renew };
    stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, window);
    renderIt();
    await act(async () => { vi.advanceTimersByTime(600); });
    screen.getByRole('button').click();
    expect(renew).toHaveBeenCalledTimes(1);
  });
  it('no button when the consent system has no preferences function', async () => {
    w.dataLayer = [];
    stop = startExternalConsent({ adapter: 'gcm', snippet: [] }, window);
    renderIt();
    await act(async () => { vi.advanceTimersByTime(6000); });
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('footer link name', () => {
  it.each([['pl', 'Ustawienia cookies'], ['en', 'Cookie settings']])('external mode (%s) uses the name the seller banner refers to', async (locale, name) => {
    w.Cookiebot = { hasResponse: true, consent: {}, renew: vi.fn() };
    stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, window);
    renderIt(locale);
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(screen.getByRole('button').textContent).toBe(name);
  });
  it.each([['pl', 'Preferencje ciasteczek'], ['en', 'Cookie preferences']])('Sellf banner (%s) keeps its name', (locale, name) => {
    setExternalConsentMode(false);
    renderIt(locale, { consent_provider: 'sellf', cookie_consent_enabled: true } as never);
    expect(screen.getByRole('button').textContent).toBe(name);
  });
});
