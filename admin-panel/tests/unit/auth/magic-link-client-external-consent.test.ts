// @vitest-environment happy-dom
/** Free-signup magic link carries the attribution consent settled from the seller's consent system. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendMagicLinkRequest } from '@/lib/auth/magic-link/client';
import { setExternalConsentMode } from '@/lib/consent/browser';
import { startExternalConsent } from '@/lib/consent/external';

const w = window as unknown as Record<string, unknown>;
afterEach(() => { setExternalConsentMode(false); delete w.Cookiebot; localStorage.clear(); vi.unstubAllGlobals(); });

describe('sendMagicLinkRequest in external consent mode', () => {
  it('free_product flow sends the attribution with the system\'s consent level', async () => {
    w.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: true } };
    setExternalConsentMode(true);
    const stop = startExternalConsent({ adapter: 'cookiebot', snippet: [] }, window);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    vi.stubGlobal('fetch', fetchMock);
    await sendMagicLinkRequest({ email: 'a@b.com', captchaToken: 't', flow: 'free_product', productSlug: 'p' });
    stop();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.attribution.consent).toBe('marketing');
  });
});
