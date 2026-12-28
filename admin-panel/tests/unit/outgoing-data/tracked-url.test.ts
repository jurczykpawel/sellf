// @vitest-environment happy-dom
/**
 * The page address that leaves the browser or the server keeps the campaign parameters only.
 */
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/checkout/upsell' }));
vi.mock('next/script', () => ({ default: () => null }));

import TrackingProvider from '@/components/TrackingProvider';
import { trackEvent } from '@/lib/tracking/client';
import { trackedUrl } from '@/lib/tracking/tracked-url';

const origin = 'https://shop.example';
const full = `${origin}/checkout/upsell?email=anna@example.com&name=Anna&purchase_return=%2Fp%2Fa%3Fsession_id%3Dcs_1&utm_source=fb#x`;
const data = { transactionId: 't1', value: 1, currency: 'PLN', items: [] };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('trackedUrl', () => {
  it.each([
    [full, `${origin}/checkout/upsell?utm_source=fb`],
    [`${origin}/p/kurs/payment-status?session_id=cs_test_1`, `${origin}/p/kurs/payment-status`],
    [`${origin}/p/a?utm_campaign=x&gclid=1&gbraid=2&wbraid=3&fbclid=4&ttclid=5&msclkid=6&token=t`,
      `${origin}/p/a?utm_campaign=x&gclid=1&gbraid=2&wbraid=3&fbclid=4&ttclid=5&msclkid=6`],
    ['', ''], ['not a url', ''],
  ])('%s', (input, expected) => expect(trackedUrl(input)).toBe(expected));
});

describe('browser', () => {
  it('sends the CAPI proxy the cleaned address', async () => {
    window.happyDOM.setURL(full);
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await trackEvent('view_item', data, { gtmEnabled: false, fbPixelEnabled: false, fbCAPIEnabled: true });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).event_source_url).toBe(`${origin}/checkout/upsell?utm_source=fb`);
  });

  it.each([
    [`${origin}/p/kurs/payment-status?session_id=cs_1`, `${origin}/p/kurs/payment-status`],
    ['https://ads.example/x?q=1', 'https://ads.example/x?q=1'],
  ])('gives Umami the cleaned address, and cleans a referrer of the shop (%s)', (referrer, expected) => {
    window.happyDOM.setURL(full);
    const track = vi.fn();
    Object.assign(window, { umami: { track } });
    render(createElement(TrackingProvider, { config: { umami_website_id: '11111111-1111-4111-8111-111111111111' } }));
    const sent = track.mock.calls[0][0]({ website: 'w', url: full, referrer });
    expect(sent).toEqual({ website: 'w', url: `${origin}/checkout/upsell?utm_source=fb`, referrer: expected });
  });
});
