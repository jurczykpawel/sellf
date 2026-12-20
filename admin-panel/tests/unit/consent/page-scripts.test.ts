/** Banner code on the page (layout) and the CSP sources it needs (proxy). */
import { describe, expect, it } from 'vitest';
import { consentHeadScripts, externalConsentCspSources, isConsentBannerPath, isPaymentPath, TRACKSTACK_SCRIPT_PATH } from '@/lib/consent/external/page';

const cookiebot = { src: 'https://consent.cookiebot.com/uc.js', attrs: { id: 'Cookiebot', 'data-cbid': 'abc', async: '' } };
const external = (value: unknown) => ({ consent_provider: 'external', external_consent: value });

const withLocales = (paths: string[]) => paths.flatMap(p => [p, `/pl${p === '/' ? '' : p}`, `/en${p === '/' ? '' : p}`]);
const SHOP_PATHS = withLocales(['/', '/store', '/about', '/p/kurs', '/p/kurs/payment-status', '/product/kurs', '/offer/kurs', '/v/grupa-1',
  '/checkout', '/checkout/kurs', '/privacy', '/terms', '/polityka-prywatnosci', '/legal/terms']).concat(['/payment/success', '/payment/error', '/pl/p/kurs/']);
const NOT_SHOP_PATHS = withLocales(['/dashboard', '/dashboard/integrations', '/admin/payments', '/admin/templates/history', '/admin/templates/preview',
  '/login', '/my-products', '/my-purchases', '/my-affiliate', '/profile', '/affiliates/apply', '/auth/callback', '/auth/confirm',
  '/access-denied', '/order/abc/participants', '/order/abc/transfer', '/p/kurs/other', '/checkout/kurs/x', '/storefoo'])
  .concat(['/api/consent', '/template-preview/1', '/payment/other', '/payment']);

describe('isConsentBannerPath', () => {
  it.each(SHOP_PATHS)('shop page %s gets the banner code', path => expect(isConsentBannerPath(path)).toBe(true));
  it.each(NOT_SHOP_PATHS)('%s gets nothing', path => expect(isConsentBannerPath(path)).toBe(false));
});

describe('consentHeadScripts', () => {
  it('renders nothing on the admin panel, sign-in and buyer account pages', () => {
    for (const path of NOT_SHOP_PATHS) expect(consentHeadScripts(external({ adapter: 'auto', snippet: [cookiebot] }), path)).toEqual([]);
  });

  it('always hands TrackStack an explicit sGTM list: empty when the seller gave none', () => {
    const scripts = consentHeadScripts(external({ adapter: 'trackstack', snippet: [], trackstack: { gtmId: 'GTM-ABC', tools: ['ga4'], policyHref: '/privacy' } }), '/p/kurs');
    expect(JSON.parse(scripts[0].inline!).sgtmOrigins).toEqual([]);
    const own = consentHeadScripts(external({ adapter: 'trackstack', snippet: [], trackstack: { gtmId: 'GTM-ABC', tools: ['ga4'], policyHref: '/privacy', sgtmOrigins: ['https://t.shop.org'] } }), '/p/kurs');
    expect(JSON.parse(own[0].inline!).sgtmOrigins).toEqual(['https://t.shop.org']);
  });

  it('gives TrackStack no tools in the panel\'s live check, so it loads no GTM there', () => {
    const scripts = consentHeadScripts(external({ adapter: 'trackstack', snippet: [], trackstack: {
      gtmId: 'GTM-ABC', tools: ['ga4', 'meta-pixel'], policyHref: '/privacy', sgtmOrigins: ['https://t.shop.org'], umami: { websiteId: '0b8c2d5e-1111-2222-3333-444444444444', src: 'https://stats.shop.org/script.js' }, cookie: { name: 'shop_consent' },
    } }), '/pl/privacy', { consentCheck: true });
    expect(JSON.parse(scripts[0].inline!)).toEqual({ tools: [], sgtmOrigins: [], policyHref: '/privacy', cookie: { name: 'shop_consent' } });
  });

  it('renders nothing for the Sellf banner, broken settings and the admin panel', () => {
    expect(consentHeadScripts({ consent_provider: 'sellf' }, '/p/kurs')).toEqual([]);
    expect(consentHeadScripts(external({ adapter: 'nope', snippet: [] }), '/p/kurs')).toEqual([]);
    expect(consentHeadScripts(external({ adapter: 'auto', snippet: [cookiebot] }), '/pl/dashboard/integrations')).toEqual([]);
    expect(consentHeadScripts(null, '/')).toEqual([]);
  });

  it('renders the seller scripts on storefront pages, the payment page included', () => {
    for (const path of ['/', '/pl/p/kurs', '/en/checkout/kurs', '/p/kurs/payment-status']) {
      expect(consentHeadScripts(external({ adapter: 'auto', snippet: [cookiebot, { attrs: {}, inline: 'window.x=1' }] }), path))
        .toEqual([{ src: cookiebot.src, attrs: cookiebot.attrs }, { attrs: {}, inline: 'window.x=1' }]);
    }
  });

  it('puts the TrackStack config block and Sellf\'s own synchronous visitor-prefs.js first, without gtmPath', () => {
    const scripts = consentHeadScripts(external({
      adapter: 'trackstack',
      snippet: [],
      trackstack: { sourceBrand: 'shop', gtmId: 'GTM-ABC', tools: ['ga4'], gtmPath: '/r9b5/', cookie: { name: 'shop_consent' }, policyHref: '/x</script><script>alert(1)' },
    }), '/p/kurs');
    expect(scripts).toHaveLength(2);
    expect(scripts[0].attrs).toEqual({ type: 'application/json', id: 'visitor-prefs-config' });
    expect(scripts[0].inline).not.toContain('<');
    expect(JSON.parse(scripts[0].inline!)).toEqual({ sourceBrand: 'shop', gtmId: 'GTM-ABC', tools: ['ga4'], sgtmOrigins: [], cookie: { name: 'shop_consent' }, policyHref: '/x</script><script>alert(1)' });
    expect(scripts[1]).toEqual({ src: TRACKSTACK_SCRIPT_PATH, attrs: {} });
  });
});

describe('externalConsentCspSources', () => {
  it('is empty for the Sellf banner', () => {
    expect(externalConsentCspSources({ consent_provider: 'sellf' })).toEqual({ connect: [], frame: [], style: [], font: [], img: [] });
  });

  it('adds the script origins and the hosts of the recognized system to connect/frame/style/font/img', () => {
    const csp = externalConsentCspSources(external({ adapter: 'auto', snippet: [cookiebot, { src: 'https://cdn.example.org/a.js', attrs: { async: '' } }] }));
    for (const directive of ['connect', 'frame', 'style', 'font', 'img'] as const) {
      expect(csp[directive]).toContain('https://consent.cookiebot.com');
      expect(csp[directive]).toContain('https://consentcdn.cookiebot.com');
      expect(csp[directive]).toContain('https://cdn.example.org');
      expect(csp[directive].join(' ')).not.toMatch(/unsafe-(inline|eval)/);
    }
  });

  it('adds what TrackStack loads: Google, the server container, Meta and Umami', () => {
    const csp = externalConsentCspSources(external({
      adapter: 'trackstack',
      snippet: [],
      trackstack: { gtmId: 'GTM-ABC', tools: ['ga4', 'meta-pixel'], policyHref: '/privacy', sgtmOrigins: ['https://t.shop.org/x'], umami: { websiteId: '0b8c2d5e-1111-2222-3333-444444444444', src: 'https://stats.shop.org/script.js' } },
    }));
    expect(csp.connect).toEqual(expect.arrayContaining(['https://www.googletagmanager.com', 'https://t.shop.org', 'https://www.facebook.com', 'https://stats.shop.org']));
    expect(csp.frame).toContain('https://t.shop.org');
    expect(csp.img).toEqual(expect.arrayContaining(['https://www.googletagmanager.com', 'https://www.facebook.com']));
  });

  it('never adds a default server container: without sgtmOrigins no sGTM origin reaches the CSP', () => {
    const csp = externalConsentCspSources(external({ adapter: 'trackstack', snippet: [], trackstack: { gtmId: 'GTM-ABC', tools: ['ga4'], policyHref: '/privacy' } }));
    const all = Object.values(csp).flat().join(' ');
    expect(all).not.toContain('techskills.academy');
    expect(csp.frame).toEqual([]);
    expect(csp.connect).toEqual(expect.arrayContaining(['https://www.googletagmanager.com', 'https://*.google-analytics.com']));
  });

  it('uses Google Analytics directly when TrackStack has no server container', () => {
    const csp = externalConsentCspSources(external({ adapter: 'trackstack', snippet: [], trackstack: { gtmId: 'GTM-ABC', tools: ['ga4'], policyHref: '/privacy', sgtmOrigins: [] } }));
    expect(csp.connect).toEqual(expect.arrayContaining(['https://*.google-analytics.com', 'https://*.analytics.google.com']));
  });
});

describe('isPaymentPath', () => {
  it('matches checkout, payment status and payment result pages only', () => {
    expect(isPaymentPath('/pl/checkout/kurs')).toBe(true);
    expect(isPaymentPath('/checkout')).toBe(true);
    expect(isPaymentPath('/en/p/kurs/payment-status')).toBe(true);
    expect(isPaymentPath('/payment/success')).toBe(true);
    expect(isPaymentPath('/payment/error')).toBe(true);
    expect(isPaymentPath('/p/kurs')).toBe(false);
    expect(isPaymentPath('/store')).toBe(false);
  });
});
