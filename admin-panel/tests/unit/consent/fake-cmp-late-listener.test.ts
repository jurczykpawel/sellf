// @vitest-environment happy-dom
/**
 * The stand-ins of tests/consent-external.spec.ts must answer like a real consent system when the
 * buyer decides before Sellf starts listening (a slow page): the earlier decision is still readable.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readExternalConsent, startExternalConsent } from '@/lib/consent/external';
import type { ExternalConsentSettings } from '@/lib/consent/external/settings';

const CASES: Array<Pick<ExternalConsentSettings, 'adapter' | 'mapping' | 'trackstack'>> = [
  { adapter: 'trackstack', trackstack: { cookie: { name: 'cc_cookie' }, tools: [] } },
  { adapter: 'vanilla' },
  { adapter: 'cookiebot' },
  { adapter: 'cookieyes' },
  { adapter: 'onetrust' },
  { adapter: 'tcf' },
  { adapter: 'gcm' },
  { adapter: 'klaro', mapping: { analytics: ['ga'], marketing: ['meta-pixel'] } },
  { adapter: 'custom', mapping: { cookie: 'fake_consent', analytics: ['stat:yes'], marketing: ['mkt:yes'] } },
  { adapter: 'didomi', mapping: { analytics: ['c:ga'], marketing: ['c:fb'] } },
];

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  document.body.innerHTML = '';
  for (const cookie of document.cookie.split(';')) document.cookie = `${cookie.split('=')[0].trim()}=;path=/;max-age=0`;
  for (const name of ['CookieConsent', 'Cookiebot', 'getCkyConsent', 'OneTrust', 'OnetrustActiveGroups', '__tcfapi', 'dataLayer', 'klaro', 'Didomi', 'didomiOnReady']) {
    delete (window as unknown as Record<string, unknown>)[name];
  }
});

describe.each(CASES)('stand-in $adapter', (settings) => {
  it.each([['reject', false], ['accept', true]] as const)('a "%s" clicked before Sellf listens is read', (button, granted) => {
    new Function(readFileSync(path.join(__dirname, '../../fixtures/fake-cmp', `${settings.adapter}.js`), 'utf8'))();
    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(100);
    document.querySelector<HTMLButtonElement>(`[data-testid="fake-cmp-${button}"]`)!.click();

    const stop = startExternalConsent({ ...settings, snippet: [] });
    vi.advanceTimersByTime(1000);
    expect(readExternalConsent()).toEqual({ analytics: granted, marketing: granted });
    stop();
  });
});
