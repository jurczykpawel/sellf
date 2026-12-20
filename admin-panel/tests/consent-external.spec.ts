/**
 * "Banner from your site" (consent_provider = 'external') in a real browser, on stand-ins for the
 * consent systems (tests/fixtures/fake-cmp/*.js, served from the foreign https origin fake-cmp.test).
 * GTM and the Meta Pixel are intercepted: nothing leaves the machine except the real Stripe test-mode purchase.
 * @see src/lib/consent/external/ and docs/agents/features/consent-providers.md
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { test, startNativeCheckout } from './helpers/checkout-intent';
import { createTestAdmin, setAuthSession } from './helpers/admin-auth';
import { declineLinkSignup } from './helpers/stripe-link';

test.describe.configure({ mode: 'serial' });

const db = createClient(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = randomUUID().slice(0, 8);
const GTM_ID = 'GTM-EXT0001';
const PIXEL_ID = '1234567890123456';
const STORE_PAGE = '/en';

type Case = { id: string; adapter: string; mapping?: Record<string, unknown>; trackstack?: Record<string, unknown>; attrs?: Record<string, string>; name?: string };
const CASES: Case[] = [
  { id: 'trackstack', adapter: 'trackstack', trackstack: { cookie: { name: 'cc_cookie' }, tools: [] } },
  { id: 'vanilla', adapter: 'vanilla' },
  { id: 'cookiebot', adapter: 'cookiebot' },
  { id: 'cookiebot', adapter: 'auto', name: 'cookiebot (auto-detected)' },
  { id: 'cookieyes', adapter: 'cookieyes' },
  { id: 'onetrust', adapter: 'onetrust' },
  { id: 'tcf', adapter: 'tcf' },
  { id: 'gcm', adapter: 'gcm' },
  { id: 'klaro', adapter: 'klaro', mapping: { analytics: ['ga'], marketing: ['meta-pixel'] } },
  { id: 'custom', adapter: 'custom', mapping: { cookie: 'fake_consent', analytics: ['stat:yes'], marketing: ['mkt:yes'] } },
  { id: 'didomi', adapter: 'didomi', mapping: { analytics: ['c:ga'], marketing: ['c:fb'] } },
];

const fixture = (id: string) => readFileSync(path.join(__dirname, 'fixtures/fake-cmp', `${id}.js`), 'utf8');
const label = (c: Case) => c.name ?? c.id;

let original: Record<string, unknown>;
test.beforeAll(async () => {
  const { data, error } = await db.from('integrations_config').select('*').eq('id', 1).single();
  if (error || !data) throw error ?? new Error('integrations_config row 1 is missing');
  original = data;
});
test.afterEach(async () => {
  const { error } = await db.from('integrations_config').upsert(original);
  if (error) throw error;
});

async function configure(c: Case) {
  const snippet = c.trackstack ? [] : [{ src: `https://fake-cmp.test/${c.id}.js`, attrs: { async: '', ...c.attrs } }];
  const { error } = await db.from('integrations_config').update({
    gtm_container_id: GTM_ID, facebook_pixel_id: PIXEL_ID, gtm_server_container_url: null, umami_website_id: null, umami_script_url: null,
    cookie_consent_enabled: true, consent_provider: 'external',
    external_consent: { adapter: c.adapter, snippet, ...(c.mapping ? { mapping: c.mapping } : {}), ...(c.trackstack ? { trackstack: c.trackstack } : {}) },
  }).eq('id', 1);
  if (error) throw error;
}

/** Stand-in for fbevents.js: replays the queue of the bootstrap stub and records every call outside the page. */
const FBEVENTS_STUB = `(function () {
  var record = function (a) { window.__recordFbq(JSON.stringify(Array.prototype.slice.call(a))); };
  window.fbq.callMethod = function () { record(arguments); };
  (window.fbq.queue || []).forEach(record); window.fbq.queue = [];
})();`;

interface Watch { gtm: string[]; pixel: string[]; fbq: unknown[][]; csp: string[] }

/** Intercepts the foreign origins, collects GTM / Pixel requests, Pixel calls and every CSP violation. */
async function watchPage(page: Page, c: Case, { stripe = 'abort' }: { stripe?: 'abort' | 'real' } = {}): Promise<Watch> {
  const seen: Watch = { gtm: [], pixel: [], fbq: [], csp: [] };
  await page.exposeFunction('__recordFbq', (json: string) => { seen.fbq.push(JSON.parse(json)); });
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown[]>;
    w.__csp = [];
    w.__dataLayerEvents = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    const layer = (window as unknown as { dataLayer: unknown[] }).dataLayer = (window as unknown as { dataLayer?: unknown[] }).dataLayer || [];
    const push = layer.push.bind(layer);
    layer.push = (...args: unknown[]) => {
      args.forEach(a => w.__dataLayerEvents.push(a && typeof a === 'object' && !Array.isArray(a) && typeof (a as { length?: number }).length === 'number' ? Array.from(a as ArrayLike<unknown>) : a));
      return push(...args);
    };
  });
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|violates the following/i.test(m.text())) seen.csp.push(m.text()); });
  await page.route('https://fake-cmp.test/**', route => route.fulfill({ contentType: 'application/javascript', body: fixture(new URL(route.request().url()).pathname.slice(1).replace(/\.js$/, '')) }));
  if (c.trackstack) await page.route('**/vendor/trackstack/visitor-prefs.js', route => route.fulfill({ contentType: 'application/javascript', body: fixture('trackstack') }));
  await page.route('https://www.googletagmanager.com/gtm.js*', route => { seen.gtm.push(route.request().url()); return route.fulfill({ contentType: 'application/javascript', body: '// gtm stand-in' }); });
  await page.route('https://connect.facebook.net/**', route => { seen.pixel.push(route.request().url()); return route.fulfill({ contentType: 'application/javascript', body: FBEVENTS_STUB }); });
  if (stripe === 'abort') await page.route('https://js.stripe.com/**', route => route.abort());
  if (stripe !== 'real') await page.route('**/api/create-payment-intent', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ clientSecret: 'cs_test_mock_secret', checkoutSessionId: 'cs_test_mock', amount: 10000 }) }));
  return seen;
}

const press = (page: Page, action: 'accept' | 'reject' | 'withdraw') => page.getByTestId(`fake-cmp-${action}`).click();
/** Waits until Sellf has acted on the decision (`<html data-sellf-consent>`) and the network is quiet: only then is "nothing loaded" believable. */
async function settled(page: Page, decision: 'none' | 'all') {
  await expect(page.locator('html')).toHaveAttribute('data-sellf-consent', decision, { timeout: 15000 });
  await page.waitForLoadState('networkidle');
}
const inPage = <T,>(page: Page, name: string) => page.evaluate((n) => (window as unknown as Record<string, T>)[n], name);
const sellfEvents = (page: Page) => inPage<unknown[]>(page, '__dataLayerEvents').then(list => list.filter(e => e && typeof e === 'object' && !Array.isArray(e) && 'event' in (e as object)));

async function expectCleanCsp(page: Page, seen: Watch) {
  expect(await inPage<string[]>(page, '__csp')).toEqual([]);
  expect(seen.csp).toEqual([]);
}

for (const c of CASES) {
  test.describe(`stand-in: ${label(c)}`, () => {
    test('no Sellf banner, banner code first in head, reject loads nothing, accept loads GTM and Pixel', async ({ page }) => {
      await configure(c);
      const seen = await watchPage(page, c);
      await page.goto(STORE_PAGE);
      await expect(page.getByTestId('fake-cmp-accept')).toBeVisible({ timeout: 30000 });
      await expect(page.locator('#cc-main')).toHaveCount(0);
      // Next's own async chunks are hoisted above everything by React; the banner code must lead all other scripts.
      const nonced = await page.evaluate(() => [...document.head.querySelectorAll('script[nonce]')]
        .map(s => ({ src: s.getAttribute('src'), id: s.id })).filter(s => !s.src?.startsWith('/_next/')).slice(0, 2));
      if (c.trackstack) {
        expect(nonced[0].id).toBe('visitor-prefs-config');
        expect(nonced[1].src).toBe('/vendor/trackstack/visitor-prefs.js');
      } else {
        expect(nonced[0].src).toBe(`https://fake-cmp.test/${c.id}.js`);
      }
      expect([seen.gtm.length, seen.pixel.length]).toEqual([0, 0]);

      await press(page, 'reject');
      await settled(page, 'none');
      expect([seen.gtm.length, seen.pixel.length]).toEqual([0, 0]);
      expect(await sellfEvents(page)).toEqual([]);

      await press(page, 'accept');
      if (c.trackstack) {
        // TrackStack loads GTM itself: Sellf must stay out of the way.
        await settled(page, 'all');
        expect([seen.gtm.length, seen.pixel.length]).toEqual([0, 0]);
      } else {
        await expect.poll(() => seen.gtm.length).toBe(1);
        await expect.poll(() => seen.pixel.length).toBe(1);
        await expect.poll(async () => (await sellfEvents(page)).some(e => (e as { event?: string }).event === 'gtm.js')).toBe(true);
      }
      await expectCleanCsp(page, seen);
    });

    test('withdrawing after accept revokes the Pixel, reloads the page and stops Sellf events', async ({ page }) => {
      await configure(c);
      const seen = await watchPage(page, c);
      await page.goto(STORE_PAGE);
      await press(page, 'accept');
      if (!c.trackstack) {
        await expect.poll(() => seen.gtm.length).toBe(1);
        await expect.poll(() => seen.pixel.length).toBe(1);
      }
      await expectCleanCsp(page, seen);
      await page.evaluate(() => { (window as unknown as Record<string, unknown>).__alive = true; });
      const gtmBefore = seen.gtm.length, pixelBefore = seen.pixel.length;

      const reloaded = page.waitForEvent('load', { timeout: c.trackstack ? 3000 : 15000 }).then(() => true, () => false);
      await press(page, 'withdraw');
      if (c.trackstack) {
        // TrackStack reloads on its own; Sellf has loaded nothing, so it has nothing to take back.
        expect(await reloaded).toBe(false);
        return;
      }
      expect(await reloaded).toBe(true);
      expect(seen.fbq.some(call => call[0] === 'consent' && call[1] === 'revoke')).toBe(true);
      expect(await inPage(page, '__alive')).toBeUndefined();
      await expect(page.getByTestId('fake-cmp-accept')).toBeVisible({ timeout: 30000 });
      await settled(page, 'none');
      expect([seen.gtm.length, seen.pixel.length]).toEqual([gtmBefore, pixelBefore]);
      expect(await sellfEvents(page)).toEqual([]);
      expect(seen.csp).toEqual([]);
    });
  });
}

test('the admin panel, sign-in and the buyer\'s products never carry the banner code', async ({ page }) => {
  const c = CASES.find(x => x.id === 'vanilla')!;
  await configure(c);
  const admin = await createTestAdmin('consent-external');
  try {
    const seen = await watchPage(page, c);
    const cmpRequests: string[] = [];
    page.on('request', r => { if (r.url().startsWith('https://fake-cmp.test/')) cmpRequests.push(r.url()); });
    await page.goto('/en/login');
    await page.waitForLoadState('networkidle');
    expect(await page.locator('script[src^="https://fake-cmp.test"]').count()).toBe(0);
    await setAuthSession(page, admin.email, admin.password);
    for (const path of ['/en/admin/payments', '/en/my-products', '/en/dashboard']) {
      // The panel polls its API, so the network never goes idle: the load event is the ready point here.
      const response = await page.goto(path, { waitUntil: 'load' });
      // The default locale has no prefix: /en/… redirects to the bare path, and the panel page itself must be what opened.
      expect(new URL(page.url()).pathname.replace(/^\/en(?=\/)/, ''), path).toBe(path.slice('/en'.length));
      expect(await page.locator('script[src^="https://fake-cmp.test"]').count(), path).toBe(0);
      expect(response?.headers()['content-security-policy'] ?? '', path).not.toContain('https://fake-cmp.test');
      await expect(page.getByTestId('fake-cmp-accept')).toHaveCount(0);
    }
    expect(cmpRequests).toEqual([]);
    expect([seen.gtm.length, seen.pixel.length]).toEqual([0, 0]);
  } finally {
    await admin.cleanup();
  }
});

async function createProduct(tag: string) {
  const { data, error } = await db.from('products').insert({ name: `Consent external ${tag} ${run}`, slug: `consent-ext-${tag}-${run}`, price: 29, currency: 'PLN', is_active: true, vat_exempt: true }).select('id,slug').single();
  if (error || !data) throw error ?? new Error('product not created');
  return data as { id: string; slug: string };
}
async function removeProduct(product: { id: string }) {
  await db.from('payment_transactions').delete().eq('product_id', product.id);
  await db.from('products').delete().eq('id', product.id);
}

for (const id of ['cookiebot', 'tcf']) {
  test.describe(`payment page with ${id}`, () => {
    let product: { id: string; slug: string };
    test.beforeAll(async () => { product = await createProduct(`${id}-withdraw`); });
    test.afterAll(async () => { await removeProduct(product); });

    test('withdrawing on the payment page revokes the Pixel and does not reload the page', async ({ page }) => {
      const c = CASES.find(x => x.id === id)!;
      await configure(c);
      const seen = await watchPage(page, c, { stripe: 'abort' });
      await page.goto(STORE_PAGE);
      await press(page, 'accept');
      await expect.poll(() => seen.pixel.length).toBe(1);
      await expect.poll(() => seen.fbq.some(call => call[0] === 'init')).toBe(true);
      // The store page already recorded `init`: only calls made on the payment page prove Sellf is listening there.
      const storePageCalls = seen.fbq.length;
      await page.goto(`/en/checkout/${product.slug}`);
      await expect(page.getByTestId('fake-cmp-withdraw')).toBeVisible({ timeout: 30000 });
      await expect.poll(() => seen.fbq.slice(storePageCalls).some(call => call[0] === 'init')).toBe(true);
      await page.evaluate(() => { (window as unknown as Record<string, unknown>).__alive = true; });
      await press(page, 'withdraw');
      await expect.poll(() => seen.fbq.some(call => call[0] === 'consent' && call[1] === 'revoke')).toBe(true);
      await settled(page, 'none');
      expect(await inPage(page, '__alive')).toBe(true);
      expect(seen.csp).toEqual([]);
    });

    for (const decision of ['reject', 'accept'] as const) {
      test(`purchase after "${decision}" stores consent ${decision === 'accept' ? 'marketing' : 'none'}${decision === 'accept' ? ' and reports purchase to dataLayer and Pixel' : ' and reports nothing'}`, async ({ page }) => {
        test.setTimeout(240000);
        expect(process.env.STRIPE_SECRET_KEY).toMatch(/^sk_test_/);
        const c = CASES.find(x => x.id === id)!;
        await configure(c);
        const product = await createProduct(`${id}-${decision}`);
        try {
          const seen = await watchPage(page, c, { stripe: 'real' });
          await page.goto(STORE_PAGE);
          await press(page, decision);
          await page.goto(`/en/checkout/${product.slug}?email=consent-${id}-${decision}-${run}@example.com`);
          const body = await (await startNativeCheckout(page)).json();
          const sessionId: string = body.checkoutSessionId;
          const fullName = page.getByRole('textbox', { name: 'Full Name' });
          if (await fullName.count()) await fullName.fill('Consent Buyer');
          const frame = page.frameLocator('iframe[src*="elements-inner-payment"]');
          await frame.locator('input[name=number]').fill('4242424242424242');
          await frame.locator('input[name=expiry]').fill('12 / 34');
          await frame.locator('input[name=cvc]').fill('123');
          await declineLinkSignup(frame);
          const country = frame.locator('select[name=country]');
          if (await country.count()) await country.selectOption('PL');
          const terms = page.getByRole('checkbox', { name: /I agree/ });
          if (await terms.count()) await terms.check();
          const pay = page.getByRole('button', { name: /^Pay / });
          await expect(pay).toBeEnabled({ timeout: 30000 });
          await pay.click({ timeout: 30000 });
          await expect.poll(async () => (await db.from('payment_transactions').select('status').eq('session_id', sessionId).maybeSingle()).data?.status, { timeout: 120000 }).toBe('completed');
          const stored = () => db.from('purchase_attribution').select('consent').eq('product_id', product.id).then(r => r.data?.map(row => row.consent));
          await expect.poll(stored, { timeout: 30000 }).toEqual([decision === 'accept' ? 'marketing' : 'none']);

          await expect(page).toHaveURL(/payment-status|payment\/success/, { timeout: 60000 });
          if (decision === 'accept') {
            await expect.poll(async () => (await sellfEvents(page)).find(e => (e as { event?: string }).event === 'purchase') !== undefined, { timeout: 30000 }).toBe(true);
            await expect.poll(() => seen.fbq.find(call => call[0] === 'track' && call[1] === 'Purchase')?.[3], { timeout: 30000 }).toEqual({ eventID: `purchase_${sessionId}` });
          } else {
            await settled(page, 'none');
            expect((await sellfEvents(page)).filter(e => (e as { event?: string }).event === 'purchase')).toEqual([]);
            expect(seen.fbq.filter(call => call[0] === 'track' && call[1] === 'Purchase')).toEqual([]);
            expect([seen.gtm.length, seen.pixel.length]).toEqual([0, 0]);
          }
          expect(seen.csp).toEqual([]);
        } finally {
          await removeProduct(product);
        }
      });
    }
  });
}

// The stand-in blocks EVERY script added without consent (it knows no classification, unlike Cookiebot, which may
// treat js.stripe.com as necessary). So this proves the mechanism, not what real Cookiebot does with Stripe.
test.describe('Cookiebot auto-blocking and the Stripe payment element', () => {
  let product: { id: string; slug: string };
  test.beforeAll(async () => { product = await createProduct('block'); });
  test.afterAll(async () => { await removeProduct(product); });
  const stripeFrame = (page: Page) => page.locator('iframe[src*="elements-inner-payment"]');

  test('control: without data-blockingmode the checkout mounts the Stripe payment element before any decision', async ({ page }) => {
    const c: Case = { id: 'cookiebot', adapter: 'cookiebot' };
    await configure(c);
    await watchPage(page, c, { stripe: 'real' });
    await page.goto(`/en/checkout/${product.slug}`);
    await expect(stripeFrame(page)).toBeAttached({ timeout: 60000 });
    await expect(page.locator('script[data-cookieconsent-blocked]')).toHaveCount(0);
  });

  test('worst case: data-blockingmode="auto" turns the Stripe script into text/plain and the payment element does not mount', async ({ page }) => {
    const c: Case = { id: 'cookiebot', adapter: 'cookiebot', attrs: { 'data-blockingmode': 'auto' } };
    await configure(c);
    await watchPage(page, c, { stripe: 'real' });
    await page.goto(`/en/checkout/${product.slug}`);
    await expect(page.locator('script[data-cookieconsent-blocked*="js.stripe.com"]')).toBeAttached({ timeout: 30000 });
    await page.waitForLoadState('networkidle');
    await expect(stripeFrame(page)).toHaveCount(0);
  });
});
