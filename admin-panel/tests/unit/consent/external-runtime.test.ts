// @vitest-environment happy-dom
/** Browser runtime of "Banner from your site": what loads after which decision, withdrawal, TrackStack, stop. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startExternalTracking } from '@/lib/consent/external/runtime';
import { isExternalConsentMode } from '@/lib/consent/browser';
import type { ExternalConsentSettings } from '@/lib/consent/external/settings';

type W = Window & Record<string, unknown>;
const w = window as unknown as W;
const settings: ExternalConsentSettings = { adapter: 'cookiebot', snippet: [] };
const cookiebot = (statistics: boolean, marketing: boolean, hasResponse = true) => { w.Cookiebot = { hasResponse, consent: { statistics, marketing } }; };

let loadGtm: ReturnType<typeof vi.fn>;
let loadPixel: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;
let stop: (() => void) | null = null;
const start = (opts: { isPaymentPage?: boolean; settings?: ExternalConsentSettings } = {}) => {
  stop = startExternalTracking({ settings: opts.settings ?? settings, loadGtm, loadPixel, isPaymentPage: opts.isPaymentPage ?? false });
};

beforeEach(() => {
  vi.useFakeTimers();
  loadGtm = vi.fn(); loadPixel = vi.fn(); reload = vi.fn();
  vi.spyOn(window.location, 'reload').mockImplementation(reload as () => void);
});
afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); vi.restoreAllMocks(); delete w.Cookiebot; delete w.fbq; });

describe('startExternalTracking', () => {
  it('marks the page with the decision Sellf acted on, so tests and support can wait for it', () => {
    const marker = () => document.documentElement.dataset.sellfConsent;
    cookiebot(false, false, false);
    start();
    expect(marker()).toBe('unknown');
    cookiebot(false, false);
    window.dispatchEvent(new Event('CookiebotOnDecline'));
    expect(marker()).toBe('none');
    cookiebot(true, false);
    window.dispatchEvent(new Event('CookiebotOnAccept'));
    expect(marker()).toBe('analytics');
    stop?.(); stop = null;
    expect(marker()).toBeUndefined();
  });
  it('no decision loads nothing', () => {
    cookiebot(false, false, false);
    start();
    vi.advanceTimersByTime(1000);
    expect(loadGtm).not.toHaveBeenCalled();
    expect(loadPixel).not.toHaveBeenCalled();
  });
  it('analytics consent loads only GTM', () => {
    cookiebot(true, false);
    start();
    expect(loadGtm).toHaveBeenCalledTimes(1);
    expect(loadPixel).not.toHaveBeenCalled();
  });
  it('full consent loads GTM and Pixel once each, also after a repeated event', () => {
    cookiebot(true, true);
    start();
    window.dispatchEvent(new Event('CookiebotOnAccept'));
    window.dispatchEvent(new Event('CookiebotOnAccept'));
    expect(loadGtm).toHaveBeenCalledTimes(1);
    expect(loadPixel).toHaveBeenCalledTimes(1);
  });
  it('a decision made after start loads the scripts', () => {
    start();
    expect(loadGtm).not.toHaveBeenCalled();
    cookiebot(true, true);
    vi.advanceTimersByTime(300);
    window.dispatchEvent(new Event('CookiebotOnAccept'));
    expect(loadGtm).toHaveBeenCalledTimes(1);
    expect(loadPixel).toHaveBeenCalledTimes(1);
  });
  it('withdrawal after loading revokes the Pixel and reloads', () => {
    const fbq = vi.fn(); w.fbq = fbq;
    cookiebot(true, true);
    start();
    cookiebot(true, false);
    window.dispatchEvent(new Event('CookiebotOnDecline'));
    expect(fbq).toHaveBeenCalledWith('consent', 'revoke');
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('withdrawal on a payment page revokes without reload', () => {
    const fbq = vi.fn(); w.fbq = fbq;
    cookiebot(true, true);
    start({ isPaymentPage: true });
    cookiebot(false, false);
    window.dispatchEvent(new Event('CookiebotOnDecline'));
    expect(fbq).toHaveBeenCalledWith('consent', 'revoke');
    expect(reload).not.toHaveBeenCalled();
  });
  it('withdrawal when nothing was loaded does not reload', () => {
    cookiebot(false, false);
    start();
    cookiebot(false, false);
    window.dispatchEvent(new Event('CookiebotOnDecline'));
    expect(reload).not.toHaveBeenCalled();
  });
  it('TrackStack mode loads neither GTM nor Pixel', () => {
    cookiebot(true, true);
    start({ settings: { adapter: 'cookiebot', snippet: [], trackstack: { site: 'x' } } });
    expect(loadGtm).not.toHaveBeenCalled();
    expect(loadPixel).not.toHaveBeenCalled();
  });
  it('is in external mode while running and out of it after stop', () => {
    cookiebot(false, false, false);
    start();
    expect(isExternalConsentMode()).toBe(true);
    stop!(); stop = null;
    expect(isExternalConsentMode()).toBe(false);
  });
});
