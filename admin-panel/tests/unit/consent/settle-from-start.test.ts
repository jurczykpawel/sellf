// @vitest-environment happy-dom
/** settleExternalConsent waits at most until start + limit, so later orders do not wait again. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settleExternalConsent, startExternalConsent } from '@/lib/consent/external';

const w = window as unknown as Record<string, unknown>;
let stop: (() => void) | null = null;
beforeEach(() => { vi.useFakeTimers(); w.Cookiebot = { hasResponse: false, consent: { statistics: false, marketing: false } }; stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, window); });
afterEach(() => { stop?.(); vi.useRealTimers(); delete w.Cookiebot; });

describe('settleExternalConsent measured from start', () => {
  it('after the limit from start with no decision the next settle resolves at once', async () => {
    const first = settleExternalConsent(3000);
    vi.advanceTimersByTime(3000);
    expect(await first).toBe('unknown');
    let resolved = false;
    settleExternalConsent(3000).then(() => { resolved = true; });
    await Promise.resolve(); await Promise.resolve();
    expect(resolved).toBe(true);
  });
  it('a decision before the limit still resolves settle', async () => {
    const pending = settleExternalConsent(3000);
    vi.advanceTimersByTime(1000);
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: false } };
    window.dispatchEvent(new Event('CookiebotOnAccept'));
    expect(await pending).toEqual({ analytics: true, marketing: false });
  });
});
