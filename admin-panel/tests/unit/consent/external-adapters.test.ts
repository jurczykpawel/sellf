// @vitest-environment happy-dom
/** Each adapter on a fake window: no decision, consent, partial, withdrawal, API error, Sellf before / after the system. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADAPTERS, startExternalConsent, readExternalConsent, onExternalConsent, settleExternalConsent, activeExternalAdapter } from '@/lib/consent/external';
import { consentFromTcData } from '@/lib/consent/external/adapters/tcf';
import { consentFromDataLayer } from '@/lib/consent/external/adapters/gcm';

type W = Window & Record<string, unknown>;
const w = window as unknown as W;
const enc = (v: unknown) => encodeURIComponent(JSON.stringify(v));
const ctx = { mapping: {} };
const clearCookies = () => document.cookie.split(';').forEach(c => { document.cookie = `${c.split('=')[0].trim()}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`; });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  clearCookies();
  for (const k of ['Cookiebot', 'getCkyConsent', 'OneTrust', 'OnetrustActiveGroups', 'Didomi', 'didomiOnReady', '__tcfapi', 'dataLayer', 'klaro', 'CookieConsent']) delete w[k];
});

describe('cookieconsent-based adapters', () => {
  it('trackstack reads the configured cookie and follows changes', () => {
    const tsCtx = { mapping: {}, trackstack: true, cookieName: 'tsa_c' };
    expect(ADAPTERS.trackstack.read(w, tsCtx)).toBe('unknown');
    const seen: unknown[] = [];
    const stop = ADAPTERS.trackstack.subscribe(w, tsCtx, c => seen.push(c));
    document.cookie = `tsa_c=${enc({ categories: ['necessary', 'analytics'] })}; path=/`;
    vi.advanceTimersByTime(600);
    document.cookie = `tsa_c=${enc({ categories: ['necessary'] })}; path=/`;
    vi.advanceTimersByTime(600);
    stop();
    expect(seen).toEqual(['unknown', { analytics: true, marketing: false }, { analytics: false, marketing: false }]);
  });
  it('vanilla reacts to cc:onChange at once', () => {
    const seen: unknown[] = [];
    ADAPTERS.vanilla.subscribe(w, ctx, c => seen.push(c))();
    const stop = ADAPTERS.vanilla.subscribe(w, ctx, c => seen.push(c));
    document.cookie = `cc_cookie=${enc({ categories: ['marketing'] })}; path=/`;
    window.dispatchEvent(new Event('cc:onChange'));
    stop();
    expect(seen.at(-1)).toEqual({ analytics: false, marketing: true });
  });
});

describe('Cookiebot', () => {
  it('no response, consent, decline and a throwing API', () => {
    w.Cookiebot = { hasResponse: false, consent: { statistics: false, marketing: false } };
    expect(ADAPTERS.cookiebot.read(w, ctx)).toBe('unknown');
    const seen: unknown[] = [];
    const stop = ADAPTERS.cookiebot.subscribe(w, ctx, c => seen.push(c));
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: true } };
    window.dispatchEvent(new Event('CookiebotOnConsentReady'));
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: false } };
    window.dispatchEvent(new Event('CookiebotOnDecline'));
    stop();
    expect(seen).toEqual(['unknown', { analytics: true, marketing: true }, { analytics: true, marketing: false }]);
    Object.defineProperty(w, 'Cookiebot', { configurable: true, get() { throw new Error('boom'); } });
    expect(ADAPTERS.cookiebot.read(w, ctx)).toBe('unknown');
  });
});

describe('CookieYes', () => {
  it('waits for user action; advertisement = marketing', () => {
    let state = { isUserActionCompleted: false, categories: { analytics: false, advertisement: false } };
    w.getCkyConsent = () => state;
    const seen: unknown[] = [];
    const stop = ADAPTERS.cookieyes.subscribe(w, ctx, c => seen.push(c));
    state = { isUserActionCompleted: true, categories: { analytics: false, advertisement: true } };
    document.dispatchEvent(new Event('cookieyes_consent_update'));
    stop();
    expect(seen).toEqual(['unknown', { analytics: false, marketing: true }]);
  });
});

describe('OneTrust', () => {
  it('default groups, custom groups, alert box open = no decision, OnConsentChanged', () => {
    let changed: () => void = () => undefined;
    let closed = false;
    w.OneTrust = { IsAlertBoxClosed: () => closed, OnConsentChanged: (cb: () => void) => { changed = cb; } };
    w.OnetrustActiveGroups = ',C0001,C0002,';
    expect(ADAPTERS.onetrust.read(w, ctx)).toBe('unknown');
    const seen: unknown[] = [];
    const stop = ADAPTERS.onetrust.subscribe(w, ctx, c => seen.push(c));
    closed = true;
    changed();
    expect(seen.at(-1)).toEqual({ analytics: true, marketing: false });
    expect(ADAPTERS.onetrust.read(w, { mapping: { analytics: ['C0009'], marketing: ['C0002'] } })).toEqual({ analytics: false, marketing: true });
    stop();
  });
});

describe('Didomi', () => {
  it('needs vendor ids; reads enabled vendors once collected', () => {
    const map = { mapping: { analytics: ['c:ga'], marketing: ['facebook'] } };
    w.didomiOnReady = [];
    expect(ADAPTERS.didomi.detect(w, ctx)).toBe(false);
    expect(ADAPTERS.didomi.detect(w, map)).toBe(true);
    w.Didomi = { shouldUserStatusBeCollected: () => false, getCurrentUserStatus: () => ({ vendors: { 'c:ga': { enabled: true }, facebook: { enabled: false } } }) };
    expect(ADAPTERS.didomi.read(w, map)).toEqual({ analytics: true, marketing: false });
    w.Didomi = { shouldUserStatusBeCollected: () => true, getCurrentUserStatus: () => ({ vendors: {} }) };
    expect(ADAPTERS.didomi.read(w, map)).toBe('unknown');
  });
});

describe('TCF', () => {
  it('decision only at tcloaded / useractioncomplete; gdprApplies false = unknown', () => {
    const consents = { 1: true, 3: true, 4: true, 8: false };
    expect(consentFromTcData({ eventStatus: 'cmpuishown', purpose: { consents } }, true)).toBe('unknown');
    expect(consentFromTcData({ eventStatus: 'useractioncomplete', gdprApplies: true, purpose: { consents } }, true)).toEqual({ analytics: false, marketing: true });
    expect(consentFromTcData({ eventStatus: 'tcloaded', gdprApplies: false }, true)).toBe('unknown');
    expect(consentFromTcData(null, false)).toBe('unknown');
  });
  it('a stub queue calls the listener later, removal uses the listener id', () => {
    const calls: unknown[][] = [];
    let listener: ((d: unknown, s: boolean) => void) | undefined;
    w.__tcfapi = (...args: unknown[]) => { calls.push(args); if (args[0] === 'addEventListener') listener = args[2] as typeof listener; };
    const seen: unknown[] = [];
    const stop = ADAPTERS.tcf.subscribe(w, ctx, c => seen.push(c));
    listener?.({ eventStatus: 'tcloaded', gdprApplies: true, listenerId: 7, purpose: { consents: { 1: true, 8: true } } }, true);
    stop();
    expect(seen).toEqual([{ analytics: true, marketing: false }]);
    expect(calls.at(-1)?.[0]).toBe('removeEventListener');
    expect(calls.at(-1)?.[3]).toBe(7);
  });
});

describe('Consent Mode', () => {
  function gtag(...args: unknown[]) { (w.dataLayer as unknown[]).push(args); }
  it('bare default = unknown, last update wins', () => {
    w.dataLayer = [];
    gtag('consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied' });
    expect(consentFromDataLayer(w.dataLayer)).toBe('unknown');
    gtag('consent', 'update', { analytics_storage: 'granted', ad_storage: 'granted', ad_user_data: 'granted' });
    expect(consentFromDataLayer(w.dataLayer)).toEqual({ analytics: true, marketing: true });
    gtag('consent', 'update', { ad_storage: 'denied' });
    expect(consentFromDataLayer(w.dataLayer)).toEqual({ analytics: true, marketing: false });
  });
});

describe('Klaro and custom cookie', () => {
  it('Klaro services named by the seller', () => {
    w.klaro = { getManager: () => ({ confirmed: true, consents: { ga: false, fb: true } }) };
    expect(ADAPTERS.klaro.read(w, { mapping: { analytics: ['ga'], marketing: ['fb'] } })).toEqual({ analytics: false, marketing: true });
    w.klaro = { getManager: () => ({ confirmed: false, consents: {} }) };
    expect(ADAPTERS.klaro.read(w, { mapping: { marketing: ['fb'] } })).toBe('unknown');
  });
  it('custom cookie text', () => {
    const map = { mapping: { cookie: 'my_c', analytics: ['stats=1'], marketing: ['ads=1'] } };
    expect(ADAPTERS.custom.read(w, map)).toBe('unknown');
    document.cookie = 'my_c=stats=1|ads=0; path=/';
    expect(ADAPTERS.custom.read(w, map)).toEqual({ analytics: true, marketing: false });
  });
});

describe('startExternalConsent', () => {
  it('stops looking for the consent system after 10 s when it never appears', () => {
    const detect = vi.spyOn(ADAPTERS.cookiebot, 'detect');
    const stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, window);
    vi.advanceTimersByTime(10_000);
    const calls = detect.mock.calls.length;
    expect(calls).toBeGreaterThan(50);
    vi.advanceTimersByTime(30_000);
    expect(detect.mock.calls.length).toBeLessThanOrEqual(calls + 1);
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: true } };
    vi.advanceTimersByTime(1_000);
    expect(activeExternalAdapter()).toBeNull();
    expect(readExternalConsent()).toBe('unknown');
    detect.mockRestore();
    stop();
  });
  it('Sellf starts before the consent system: detection waits, then the decision arrives', async () => {
    const seen: unknown[] = [];
    const stop = startExternalConsent({ adapter: 'auto', snippet: [] }, window);
    const off = onExternalConsent(c => seen.push(c));
    expect(readExternalConsent()).toBe('unknown');
    const settled = settleExternalConsent(3000);
    w.Cookiebot = { hasResponse: true, consent: { statistics: false, marketing: true } };
    vi.advanceTimersByTime(150);
    expect(activeExternalAdapter()).toBe('cookiebot');
    await expect(settled).resolves.toEqual({ analytics: false, marketing: true });
    off(); stop();
    expect(seen).toEqual([{ analytics: false, marketing: true }]);
  });
  it('Sellf starts after the system; own API wins over TCF', () => {
    w.__tcfapi = () => undefined;
    w.getCkyConsent = () => ({ isUserActionCompleted: true, categories: { analytics: true, advertisement: false } });
    const stop = startExternalConsent({ adapter: 'auto', snippet: [] }, window);
    expect(activeExternalAdapter()).toBe('cookieyes');
    expect(readExternalConsent()).toEqual({ analytics: true, marketing: false });
    stop();
  });
  it('nothing detected: unknown after the timeout', async () => {
    const stop = startExternalConsent({ adapter: 'auto', snippet: [] }, window);
    const settled = settleExternalConsent(3000);
    vi.advanceTimersByTime(3001);
    await expect(settled).resolves.toBe('unknown');
    stop();
  });
});
