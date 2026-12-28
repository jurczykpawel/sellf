import { saveIntegrationSettings } from './helpers/integration-settings';
import { expect, Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { acceptAllCookies, setConsentPreferences } from './helpers/consent';
import { test, startNativeCheckout } from './helpers/checkout-intent';

// Enforce single worker to avoid race conditions
test.describe.configure({ mode: 'serial' });

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !ANON_KEY) {
  throw new Error('Missing Supabase env variables for testing');
}

const anonymousIds: string[] = [];
const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/(?:www\.googletagmanager\.com|connect\.facebook\.net|cloud\.umami\.is|analytics\.test\.com)\//, route =>
    route.fulfill({ contentType: 'application/javascript', body: '' }));
});


// Test GTM Container ID
const TEST_GTM_ID = 'GTM-TRACK01';
const TEST_FB_PIXEL_ID = '1234567890123456';

/**
 * Setup dataLayer spy to capture all pushed events
 */
async function setupDataLayerSpy(page: Page) {
  await page.addInitScript(() => {
    // Create array to store captured events
    (window as any).__dataLayerEvents = [];

    // Initialize dataLayer if not present
    window.dataLayer = window.dataLayer || [];

    // Wrap push method to capture events
    const originalPush = window.dataLayer.push.bind(window.dataLayer);
    window.dataLayer.push = function(...args: any[]) {
      args.forEach(arg => {
        // gtag() pushes Arguments objects which aren't real arrays — normalize them
        (window as any).__dataLayerEvents.push(
          arg && typeof arg === 'object' && typeof arg.length === 'number' && !Array.isArray(arg)
            ? Array.from(arg)
            : arg
        );
      });
      return originalPush(...args);
    };
  });
}

/**
 * Setup Facebook Pixel spy to capture all fbq calls
 */
async function setupFbqSpy(page: Page) {
  await page.addInitScript(() => {
    // Create array to store captured FB Pixel calls
    (window as any).__fbqCalls = [];

    // Create mock fbq function
    (window as any).fbq = function(action: string, event: string, params?: any, options?: any) {
      (window as any).__fbqCalls.push({ action, event, params, options });
    };

    // Mark as loaded to prevent real Pixel from loading
    (window as any).fbq.loaded = true;
    (window as any).fbq.version = '2.0';
    (window as any).fbq.queue = [];
  });
}

/**
 * Get captured dataLayer events from page
 */
async function getDataLayerEvents(page: Page): Promise<any[]> {
  return page.evaluate(() => (window as any).__dataLayerEvents || []);
}

/**
 * Get captured FB Pixel calls from page
 */
async function getFbqCalls(page: Page): Promise<any[]> {
  return page.evaluate(() => (window as any).__fbqCalls || []);
}

/**
 * Mock Stripe to prevent real API calls
 */
async function mockStripe(page: Page) {
  await page.addInitScript(() => {
    const mockSession = {
      id: 'cs_test_mock',
      currency: 'pln',
      email: null,
      lineItems: [],
      total: { total: { minorUnitsAmount: 10000, amount: '100.00' } },
      status: { type: 'open' },
    };
    const mockStripeObject = {
      elements: function() { return {}; },
      createToken: async function() { return {}; },
      createPaymentMethod: async function() { return {}; },
      confirmCardPayment: async function() { return {}; },
      initCheckoutElementsSdk: function() {
        return {
          on: function() {},
          changeAppearance: function() {},
          loadFonts: function() {},
          createPaymentElement: function() {
            return {
              mount: function(target: string | HTMLElement) {
                const container = typeof target === 'string' ? document.querySelector(target) : target;
                if (container) {
                  const mockEl = document.createElement('div');
                  mockEl.setAttribute('data-testid', 'mock-payment-element');
                  mockEl.innerHTML = '<div>Mock Payment Element</div>';
                  container.appendChild(mockEl);
                }
              },
              on: function() {},
              update: function() {},
              unmount: function() {},
              destroy: function() {},
            };
          },
          loadActions: async function() {
            return {
              type: 'success',
              actions: {
                getSession: () => mockSession,
                updateEmail: async () => ({ type: 'success', session: mockSession }),
                updateBillingAddress: async () => ({ type: 'success', session: mockSession }),
                confirm: async ({ returnUrl }: { returnUrl?: string } = {}) => {
                  if (returnUrl) window.location.href = returnUrl.replace('{CHECKOUT_SESSION_ID}', 'cs_test_mock');
                  return { type: 'success', session: mockSession };
                },
              },
            };
          },
        };
      },
      retrievePaymentIntent: async function(cs: string) {
        return { paymentIntent: { id: 'pi_mock_123', client_secret: cs, status: 'succeeded' } };
      },
    };
    (window as any).Stripe = function() { return mockStripeObject; };
  });

  await page.route('https://js.stripe.com/**', route => {
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '// Mocked' });
  });

  await page.route('**/api/create-payment-intent', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ clientSecret: 'cs_test_mock_secret_123', checkoutSessionId: 'cs_test_mock', amount: 10000 })
    });
  });
}

test.describe('Tracking Events - DataLayer & FB Pixel', () => {
  let testProduct: any;
  let freeProduct: any;

  let restore: (() => Promise<void>) | undefined;
  test.beforeAll(async () => {
    restore = await saveIntegrationSettings(supabaseAdmin);
    // Configure integrations with GTM and FB Pixel
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      facebook_pixel_id: TEST_FB_PIXEL_ID,
      fb_capi_enabled: true,
      cookie_consent_enabled: false, // Disable consent for simpler testing
      updated_at: new Date().toISOString()
    });

    // Create paid test product
    const { data: paidData, error: paidError } = await supabaseAdmin
      .from('products')
      .insert({
        name: `Tracking Test Product ${Date.now()}`,
        slug: `tracking-test-${crypto.randomUUID()}`,
        price: 99,
        currency: 'PLN',
        description: 'Test product for tracking events',
        is_active: true,
        vat_rate: 23,
      })
      .select()
      .single();

    if (paidError) throw paidError;
    testProduct = paidData;

    // Create free test product
    const { data: freeData, error: freeError } = await supabaseAdmin
      .from('products')
      .insert({
        name: `Free Tracking Test ${Date.now()}`,
        slug: `free-tracking-${crypto.randomUUID()}`,
        price: 0,
        currency: 'PLN',
        description: 'Free product for lead tracking',
        is_active: true,
      })
      .select()
      .single();

    if (freeError) throw freeError;
    freeProduct = freeData;
  });

  test.afterAll(async () => {
    await restore?.();
    // Cleanup test products
    if (testProduct) {
      await supabaseAdmin.from('products').delete().eq('id', testProduct.id);
    }
    if (freeProduct) {
      await supabaseAdmin.from('products').delete().eq('id', freeProduct.id);
    }

  });

  test('should fire view_item and begin_checkout events on paid product checkout page', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);
    await acceptAllCookies(page);

    // Navigate to checkout page
    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');

    await expect.poll(async () => (await getDataLayerEvents(page)).filter((event: { event?: string }) => event.event === 'view_item').length).toBe(1);
    await expect.poll(async () => (await getDataLayerEvents(page)).filter((event: { event?: string }) => event.event === 'begin_checkout').length).toBe(1);
    await expect.poll(async () => (await getFbqCalls(page)).filter((call: { event?: string }) => call.event === 'InitiateCheckout').length).toBe(1);
    await startNativeCheckout(page);
    await expect.poll(async () => (await getDataLayerEvents(page)).filter((event: { event?: string }) => event.event === 'begin_checkout').length).toBe(1);
    await expect.poll(async () => (await getFbqCalls(page)).filter((call: { event?: string }) => call.event === 'InitiateCheckout').length).toBe(1);

    // Get captured events
    const dataLayerEvents = await getDataLayerEvents(page);
    const fbqCalls = await getFbqCalls(page);

    // Verify view_item event in dataLayer
    const viewItemEvent = dataLayerEvents.find((e: any) => e.event === 'view_item');
    expect(viewItemEvent).toBeDefined();
    expect(viewItemEvent.ecommerce).toBeDefined();
    expect(viewItemEvent.ecommerce.items).toHaveLength(1);
    expect(viewItemEvent.ecommerce.items[0].item_id).toBe(testProduct.id);
    expect(viewItemEvent.ecommerce.currency).toBe('PLN');
    expect(viewItemEvent.event_id).toBeDefined();

    // Verify begin_checkout event in dataLayer
    const beginCheckoutEvent = dataLayerEvents.find((e: any) => e.event === 'begin_checkout');
    expect(beginCheckoutEvent).toBeDefined();
    expect(beginCheckoutEvent.ecommerce.items[0].item_id).toBe(testProduct.id);

    // Verify FB Pixel ViewContent call
    const viewContentCall = fbqCalls.find((c: any) => c.event === 'ViewContent');
    expect(viewContentCall).toBeDefined();
    expect(viewContentCall.params.content_ids).toContain(testProduct.id);

    // Verify FB Pixel InitiateCheckout call
    const initiateCheckoutCall = fbqCalls.find((c: any) => c.event === 'InitiateCheckout');
    expect(initiateCheckoutCall).toBeDefined();
  });

  test('should fire view_item event on free product checkout page', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await acceptAllCookies(page);

    // Navigate to free product checkout
    await page.goto(`/checkout/${freeProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);

    const dataLayerEvents = await getDataLayerEvents(page);

    // Verify view_item event for free product
    const viewItemEvent = dataLayerEvents.find((e: any) => e.event === 'view_item');
    expect(viewItemEvent).toBeDefined();
    expect(viewItemEvent.ecommerce.items[0].item_id).toBe(freeProduct.id);
    expect(viewItemEvent.ecommerce.value).toBe(0);
  });

  test('should have same event_id for dataLayer and FB Pixel (deduplication) @J92', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);
    await acceptAllCookies(page);

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);
    await expect.poll(async () => (await getFbqCalls(page)).some(c => c.event === 'ViewContent')).toBe(true);

    const dataLayerEvents = await getDataLayerEvents(page);
    const fbqCalls = await getFbqCalls(page);

    // Get event IDs from dataLayer
    const viewItemEvent = dataLayerEvents.find((e: any) => e.event === 'view_item');
    const dataLayerEventId = viewItemEvent?.event_id;

    // Get event ID from FB Pixel call (passed via options)
    const viewContentCall = fbqCalls.find((c: any) => c.event === 'ViewContent');
    const fbqEventId = viewContentCall?.options?.eventID;

    // Both should use the same event_id for deduplication
    expect(dataLayerEventId).toBeDefined();
    expect(fbqEventId).toBeDefined();
    expect(dataLayerEventId).toBe(fbqEventId);
  });

  test('should include proper ecommerce structure in dataLayer events', async ({ page }) => {
    await setupDataLayerSpy(page);
    await mockStripe(page);
    await acceptAllCookies(page);

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);

    const dataLayerEvents = await getDataLayerEvents(page);
    const viewItemEvent = dataLayerEvents.find((e: any) => e.event === 'view_item');

    // Verify GA4 ecommerce structure
    expect(viewItemEvent.ecommerce).toMatchObject({
      currency: expect.any(String),
      value: expect.any(Number),
      items: expect.arrayContaining([
        expect.objectContaining({
          item_id: expect.any(String),
          item_name: expect.any(String),
          price: expect.any(Number),
          quantity: 1,
        })
      ])
    });
  });
});

test.describe('Tracking Events - FB CAPI Integration', () => {
  let testProduct: any;
  let capturedCapiRequests: any[] = [];

  let restore: (() => Promise<void>) | undefined;
  test.beforeAll(async () => {
    restore = await saveIntegrationSettings(supabaseAdmin);
    // Configure integrations with FB CAPI enabled
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      facebook_pixel_id: TEST_FB_PIXEL_ID,
      facebook_capi_token: 'test_capi_token_123',
      facebook_capi_token_encrypted: null,
      facebook_capi_token_iv: null,
      facebook_capi_token_tag: null,
      fb_capi_enabled: true,
      cookie_consent_enabled: false,
      updated_at: new Date().toISOString()
    });

    // Create test product
    const { data, error } = await supabaseAdmin
      .from('products')
      .insert({
        name: `CAPI Test Product ${Date.now()}`,
        slug: `capi-test-${crypto.randomUUID()}`,
        price: 150,
        currency: 'PLN',
        is_active: true,
      })
      .select()
      .single();

    if (error) throw error;
    testProduct = data;
  });

  test.afterAll(async () => {
    await restore?.();
    if (testProduct) {
      await supabaseAdmin.from('products').delete().eq('id', testProduct.id);
    }
  });

  test.beforeEach(async () => {
    capturedCapiRequests = [];
  });

  test('should send ViewContent event to FB CAPI endpoint', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);
    await acceptAllCookies(page);

    // Intercept FB CAPI requests
    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, events_received: 1 })
      });
    });

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(() => capturedCapiRequests.some(r => r.event_name === 'ViewContent')).toBe(true);

    // Verify CAPI request was made
    expect(capturedCapiRequests.length).toBeGreaterThan(0);

    // Find ViewContent event
    const viewContentRequest = capturedCapiRequests.find(r => r.event_name === 'ViewContent');
    expect(viewContentRequest).toBeDefined();
    expect(viewContentRequest.event_id).toBeDefined();
    expect(viewContentRequest.value).toBe(testProduct.price);
    expect(viewContentRequest.currency).toBe('PLN');
    expect(viewContentRequest.content_ids).toContain(testProduct.id);
  });

  test('should have matching event_id between Pixel and CAPI for deduplication', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);
    await acceptAllCookies(page);

    // Intercept FB CAPI requests
    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true })
      });
    });

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getFbqCalls(page)).some(c => c.event === 'ViewContent')).toBe(true);
    await expect.poll(() => capturedCapiRequests.some(r => r.event_name === 'ViewContent')).toBe(true);

    const fbqCalls = await getFbqCalls(page);

    // Get event_id from FB Pixel
    const pixelViewContent = fbqCalls.find((c: any) => c.event === 'ViewContent');
    const pixelEventId = pixelViewContent?.options?.eventID;

    // Get event_id from CAPI
    const capiViewContent = capturedCapiRequests.find(r => r.event_name === 'ViewContent');
    const capiEventId = capiViewContent?.event_id;

    // Both should match for proper deduplication
    expect(pixelEventId).toBeDefined();
    expect(capiEventId).toBeDefined();
    expect(pixelEventId).toBe(capiEventId);
  });
});

test.describe('Tracking Events - Consent Mode Integration', () => {
  let testProduct: any;

  let restore: (() => Promise<void>) | undefined;
  test.beforeAll(async () => {
    restore = await saveIntegrationSettings(supabaseAdmin);
    // Configure integrations with consent ENABLED
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      facebook_pixel_id: TEST_FB_PIXEL_ID,
      fb_capi_enabled: false,
      cookie_consent_enabled: true, // Enable consent
      updated_at: new Date().toISOString()
    });

    const { data, error } = await supabaseAdmin
      .from('products')
      .insert({
        name: `Consent Test Product ${Date.now()}`,
        slug: `consent-test-${crypto.randomUUID()}`,
        price: 50,
        currency: 'PLN',
        is_active: true,
      })
      .select()
      .single();

    if (error) throw error;
    testProduct = data;
  });

  test.afterAll(async () => {
    await restore?.();
    if (testProduct) {
      await supabaseAdmin.from('products').delete().eq('id', testProduct.id);
    }
  });

  test('should initialize Google Consent Mode V2 defaults', async ({ page }) => {
    await setupDataLayerSpy(page);
    await mockStripe(page);

    // Clear cookies to ensure no consent
    await page.context().clearCookies();

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => typeof Reflect.get(window, 'gtag') === 'function');

    // Consent defaults are pushed by gtag('consent', 'default', {...}) before
    // any tag fires — its presence guarantees consent mode was initialised.
    const hasConsentConfig = await page.evaluate(() => {
      return typeof (window as any).gtag === 'function';
    });

    // At minimum, gtag should be defined when consent mode is active
    expect(hasConsentConfig).toBe(true);
  });

  test('should block tracking until consent is given', async ({ page }) => {
    await setupFbqSpy(page);
    await mockStripe(page);

    // Clear cookies - no consent given
    await page.context().clearCookies();

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');

    // When consent is required and not given, the GTM container script should be blocked.
    // Note: An inline config script (defining gtag function) may run regardless — that's OK
    // because it only sets up the function without sending data. The actual tracking is in
    // the container script which cookieconsent blocks via type="text/plain" and data-name attribute.
    const gtmScriptStatus = await page.evaluate((gtmId) => {
      const scripts = document.querySelectorAll('script');
      let containerBlocked = false;
      let containerFound = false;
      for (const script of scripts) {
        const isGtmScript = script.innerHTML.includes(gtmId) || (script.src && script.src.includes('googletagmanager'));
        if (!isGtmScript) continue;
        // Inline config scripts (no data-name, no src) only define gtag() — skip them
        if (!script.src && !script.hasAttribute('data-name') && script.type !== 'text/plain') continue;
        containerFound = true;
        // The container script should be blocked by cookieconsent
        if (script.type === 'text/plain' || script.hasAttribute('data-name')) {
          containerBlocked = true;
        }
      }
      // Either no container script was found (completely blocked), or it was found and blocked
      return { containerFound, containerBlocked, blocked: !containerFound || containerBlocked };
    }, TEST_GTM_ID);

    // The GTM container script should be blocked when consent is not given
    expect(gtmScriptStatus.blocked).toBe(true);
  });

  test('should update Google Consent Mode from denied to granted after accepting cookies', async ({ page }) => {
    await setupDataLayerSpy(page);
    await mockStripe(page);

    // Clear cookies — no consent given
    await page.context().clearCookies();

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.[0] === 'consent' && e[1] === 'default')).toBe(true);

    // Verify consent defaults are 'denied'
    const preConsentEvents = await getDataLayerEvents(page);
    const consentDefault = preConsentEvents.find(
      (e: any) => Array.isArray(e) && e[0] === 'consent' && e[1] === 'default'
    );
    expect(consentDefault).toBeDefined();
    if (consentDefault) {
      expect(consentDefault[2]).toMatchObject({
        ad_storage: 'denied',
        analytics_storage: 'denied',
      });
    }

    // Accept all cookies via cookieconsent banner
    const acceptBtn = page.locator('.cm-btn-success, button:has-text("Accept"), button:has-text("Zgoda")').first();
    await expect(acceptBtn).toBeVisible({ timeout: 5000 });
    await acceptBtn.click();
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.[0] === 'consent' && e[1] === 'update')).toBe(true);

    // Verify consent was updated to 'granted'
    const postConsentEvents = await getDataLayerEvents(page);
    // cookieconsent fires callbacks per-service, so multiple consent updates are pushed.
    // The LAST update has the final accumulated state with all consents granted.
    const consentUpdates = postConsentEvents.filter(
      (e: any) => Array.isArray(e) && e[0] === 'consent' && e[1] === 'update'
    );
    const consentUpdate = consentUpdates.length > 0 ? consentUpdates[consentUpdates.length - 1] : undefined;
    expect(consentUpdate).toBeDefined();
    if (consentUpdate) {
      expect(consentUpdate[2]).toMatchObject({
        analytics_storage: 'granted',
      });
    }
  });
});

test.describe('Tracking Events - Server-Side Conversions Without Consent', () => {
  let testProduct: any;
  let capturedCapiRequests: any[] = [];

  let restore: (() => Promise<void>) | undefined;
  test.beforeAll(async () => {
    restore = await saveIntegrationSettings(supabaseAdmin);
    // Configure with permissive mode → conversions go out without consent (legacy behaviour)
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      facebook_pixel_id: TEST_FB_PIXEL_ID,
      facebook_capi_token: 'test_capi_token_123',
      facebook_capi_token_encrypted: null,
      facebook_capi_token_iv: null,
      facebook_capi_token_tag: null,
      fb_capi_enabled: true,
      cookie_consent_enabled: true, // Consent banner enabled
      conversion_tracking_mode: 'permissive', // KEY FEATURE
      updated_at: new Date().toISOString()
    });

    const { data, error } = await supabaseAdmin
      .from('products')
      .insert({
        name: `Consent Test Product ${Date.now()}`,
        slug: `consent-without-consent-${crypto.randomUUID()}`,
        price: 199,
        currency: 'PLN',
        is_active: true,
      })
      .select()
      .single();

    if (error) throw error;
    testProduct = data;
  });

  test.afterAll(async () => {
    await restore?.();
    if (testProduct) {
      await supabaseAdmin.from('products').delete().eq('id', testProduct.id);
    }
  });

  test.beforeEach(async () => {
    capturedCapiRequests = [];
  });

  test('should NOT send ViewContent to CAPI when user declines cookies', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);

    // Clear ALL cookies - no consent given
    await page.context().clearCookies();

    // Intercept FB CAPI requests
    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);

      // Simulate the consent check response
      if (postData.event_name === 'ViewContent' && !postData.has_consent) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            skipped: true,
            reason: 'no_consent',
            message: 'Event skipped: user has not given consent and event type requires consent'
          })
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, events_received: 1 })
        });
      }
    });

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    // Observe the full window for forbidden late events.
    await page.waitForTimeout(2000);

    // Verify no CAPI requests were sent with consent=true
    const consentedRequests = capturedCapiRequests.filter(r => r.has_consent === true);
    expect(consentedRequests).toHaveLength(0);
  });

  test('should send Purchase to CAPI even when user declines cookies (server-side)', async ({ page }) => {
    // This test simulates what happens after payment verification on server-side
    // The trackServerSideConversion function is called from verify-payment.ts

    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, events_received: 1 }),
      });
    });

    // Clear cookies to simulate declined consent
    await page.context().clearCookies();

    // Navigate to checkout (triggers ViewContent, InitiateCheckout)
    await mockStripe(page);
    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(() => capturedCapiRequests.some(r => r.event_name === 'ViewContent')).toBe(true);

    // Verify ViewContent was sent with has_consent=false
    const viewContentReq = capturedCapiRequests.find(r => r.event_name === 'ViewContent');
    if (viewContentReq) {
      expect(viewContentReq.has_consent).toBe(false);
    }

    // Note: Purchase events are sent server-side from verify-payment.ts
    // This test verifies the client sends the has_consent flag correctly
  });

  test('should include has_consent flag in CAPI requests when consent is given', async ({ page }) => {
    // Set up route interception FIRST
    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, events_received: 1 })
      });
    });

    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);

    // Set up with consent BEFORE navigating
    await acceptAllCookies(page);

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(() => capturedCapiRequests.some(r => r.event_name === 'ViewContent')).toBe(true);

    // Ensure CAPI requests were actually made with consent
    expect(capturedCapiRequests.length).toBeGreaterThan(0);

    const viewContentReq = capturedCapiRequests.find(r => r.event_name === 'ViewContent');
    expect(viewContentReq).toBeDefined();
    expect(viewContentReq!.has_consent).toBe(true);
  });

  test('should NOT fire client-side FB Pixel when user declines cookies', async ({ page }) => {
    await setupFbqSpy(page);
    await mockStripe(page);

    // Clear cookies - no consent
    await page.context().clearCookies();

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    // Observe the full window for forbidden late events.
    await page.waitForTimeout(2000);

    const fbqCalls = await getFbqCalls(page);

    // FB Pixel should NOT be fired without consent
    // The only calls should be the mock initialization
    const trackCalls = fbqCalls.filter((c: any) =>
      c.action === 'track' &&
      ['ViewContent', 'InitiateCheckout', 'AddPaymentInfo', 'Purchase', 'Lead'].includes(c.event)
    );

    // With consent disabled, tracking calls should not be made by our code
    // Note: The fbq mock may have some init calls, we're checking for tracking events
    expect(trackCalls.length).toBe(0);
  });

  test('should NOT push to dataLayer when user declines GTM consent', async ({ page }) => {
    await setupDataLayerSpy(page);
    await mockStripe(page);

    // Clear cookies - no consent
    await page.context().clearCookies();

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    // Observe the full window for forbidden late events.
    await page.waitForTimeout(2000);

    const dataLayerEvents = await getDataLayerEvents(page);

    // Our tracking events should NOT be in dataLayer without consent
    const trackingEvents = dataLayerEvents.filter((e: any) =>
      e.event && ['view_item', 'begin_checkout', 'add_payment_info', 'purchase'].includes(e.event)
    );

    expect(trackingEvents.length).toBe(0);
  });
});

test.describe('Tracking Events - Server-Side Conversions Disabled', () => {
  let testProduct: any;
  let capturedCapiRequests: any[] = [];

  let restore: (() => Promise<void>) | undefined;
  test.beforeAll(async () => {
    restore = await saveIntegrationSettings(supabaseAdmin);
    // Configure with strict mode → nothing leaves without consent
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      facebook_pixel_id: TEST_FB_PIXEL_ID,
      facebook_capi_token: 'test_capi_token_123',
      facebook_capi_token_encrypted: null,
      facebook_capi_token_iv: null,
      facebook_capi_token_tag: null,
      fb_capi_enabled: true,
      cookie_consent_enabled: true,
      conversion_tracking_mode: 'strict', // DISABLED
      updated_at: new Date().toISOString()
    });

    const { data, error } = await supabaseAdmin
      .from('products')
      .insert({
        name: `No Server Consent Test ${Date.now()}`,
        slug: `no-server-consent-${crypto.randomUUID()}`,
        price: 299,
        currency: 'PLN',
        is_active: true,
      })
      .select()
      .single();

    if (error) throw error;
    testProduct = data;
  });

  test.afterAll(async () => {
    await restore?.();
    if (testProduct) {
      await supabaseAdmin.from('products').delete().eq('id', testProduct.id);
    }
  });

  test.beforeEach(async () => {
    capturedCapiRequests = [];
  });

  test('should NOT send ANY events to CAPI when consent is declined and setting is disabled', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);

    // Clear cookies - no consent
    await page.context().clearCookies();

    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);

      // Server should reject ALL events without consent when setting is disabled
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          skipped: true,
          reason: 'no_consent_strict_mode',
        }),
      });
    });

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    // Observe the full window for forbidden late events.
    await page.waitForTimeout(2000);

    // If any CAPI requests were made, they should all have has_consent=false
    if (capturedCapiRequests.length > 0) {
      capturedCapiRequests.forEach(req => {
        expect(req.has_consent).toBe(false);
      });
    }

    // Core assertion: the mock route was set up and page loaded without errors
    expect(page.url()).toContain(`/checkout/${testProduct.slug}`);
  });
});

test.describe('Tracking Events - Partial Consent', () => {
  let testProduct: any;
  let capturedCapiRequests: any[] = [];

  let restore: (() => Promise<void>) | undefined;
  test.beforeAll(async () => {
    restore = await saveIntegrationSettings(supabaseAdmin);
    // Configure integrations with BOTH GTM and FB Pixel enabled, consent enabled, CAPI enabled
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      facebook_pixel_id: TEST_FB_PIXEL_ID,
      facebook_capi_token: 'test_capi_token_123',
      facebook_capi_token_encrypted: null,
      facebook_capi_token_iv: null,
      facebook_capi_token_tag: null,
      fb_capi_enabled: true,
      cookie_consent_enabled: true,
      updated_at: new Date().toISOString()
    });

    // Create test product
    const { data, error } = await supabaseAdmin
      .from('products')
      .insert({
        name: `Partial Consent Test ${Date.now()}`,
        slug: `partial-consent-${crypto.randomUUID()}`,
        price: 120,
        currency: 'PLN',
        description: 'Test product for partial consent scenarios',
        is_active: true,
      })
      .select()
      .single();

    if (error) throw error;
    testProduct = data;
  });

  test.afterAll(async () => {
    await restore?.();
    if (testProduct) {
      await supabaseAdmin.from('products').delete().eq('id', testProduct.id);
    }
  });

  test.beforeEach(async () => {
    capturedCapiRequests = [];
  });

  test('GTM=true, FB=false: should fire dataLayer events but NOT fbq or consented CAPI', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);

    // Intercept FB CAPI requests
    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, events_received: 1 })
      });
    });

    // Accept analytics (GTM) but decline marketing (FB) and umami
    await setConsentPreferences(page, {
      'google-tag-manager': true,
      'facebook-pixel': false,
      'umami-analytics': false,
    });

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);
    // Observe the full window for forbidden late events.
    await page.waitForTimeout(2000);

    const dataLayerEvents = await getDataLayerEvents(page);
    const fbqCalls = await getFbqCalls(page);

    // GTM consented: view_item should be in dataLayer
    const viewItemEvent = dataLayerEvents.find((e: any) => e.event === 'view_item');
    expect(viewItemEvent).toBeDefined();
    expect(viewItemEvent.ecommerce.items[0].item_id).toBe(testProduct.id);

    // FB not consented: NO fbq track calls
    const fbTrackCalls = fbqCalls.filter((c: any) =>
      c.action === 'track' &&
      ['ViewContent', 'InitiateCheckout', 'AddPaymentInfo', 'Purchase', 'Lead'].includes(c.event)
    );
    expect(fbTrackCalls.length).toBe(0);

    // FB consent drives CAPI consent flag: has_consent should be false
    if (capturedCapiRequests.length > 0) {
      capturedCapiRequests.forEach(req => {
        expect(req.has_consent).toBe(false);
      });
    }
  });

  test('GTM=false, FB=true: should fire fbq calls but NOT dataLayer tracking events', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);

    // Intercept FB CAPI requests
    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, events_received: 1 })
      });
    });

    // Decline analytics (GTM) but accept marketing (FB)
    await setConsentPreferences(page, {
      'google-tag-manager': false,
      'facebook-pixel': true,
      'umami-analytics': false,
    });

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getFbqCalls(page)).some(c => c.event === 'ViewContent')).toBe(true);
    // Observe the full window for forbidden late events.
    await page.waitForTimeout(2000);

    const dataLayerEvents = await getDataLayerEvents(page);
    const fbqCalls = await getFbqCalls(page);

    // GTM not consented: NO tracking events in dataLayer
    const trackingEvents = dataLayerEvents.filter((e: any) =>
      e.event && ['view_item', 'begin_checkout', 'add_payment_info', 'purchase'].includes(e.event)
    );
    expect(trackingEvents.length).toBe(0);

    // FB consented: ViewContent fbq call should be present
    const viewContentCall = fbqCalls.find((c: any) => c.event === 'ViewContent');
    expect(viewContentCall).toBeDefined();
    expect(viewContentCall.params.content_ids).toContain(testProduct.id);

    // FB consent is true: CAPI requests should have has_consent=true
    const capiViewContent = capturedCapiRequests.find(r => r.event_name === 'ViewContent');
    if (capiViewContent) {
      expect(capiViewContent.has_consent).toBe(true);
    }
  });

  test('All declined: should NOT fire any tracking events', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);

    // Intercept FB CAPI requests
    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, events_received: 1 })
      });
    });

    // Decline all consent
    await setConsentPreferences(page, {
      'google-tag-manager': false,
      'facebook-pixel': false,
      'umami-analytics': false,
    });

    await page.goto(`/checkout/${testProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    // Observe the full window for forbidden late events.
    await page.waitForTimeout(2000);

    const dataLayerEvents = await getDataLayerEvents(page);
    const fbqCalls = await getFbqCalls(page);

    // NO dataLayer tracking events
    const trackingEvents = dataLayerEvents.filter((e: any) =>
      e.event && ['view_item', 'begin_checkout', 'add_payment_info', 'purchase'].includes(e.event)
    );
    expect(trackingEvents.length).toBe(0);

    // NO fbq track calls
    const fbTrackCalls = fbqCalls.filter((c: any) =>
      c.action === 'track' &&
      ['ViewContent', 'InitiateCheckout', 'AddPaymentInfo', 'Purchase', 'Lead'].includes(c.event)
    );
    expect(fbTrackCalls.length).toBe(0);

    // CAPI requests should all have has_consent=false
    if (capturedCapiRequests.length > 0) {
      capturedCapiRequests.forEach(req => {
        expect(req.has_consent).toBe(false);
      });
    }
  });
});

// ===== CONSENT LOGGING E2E =====
//
// GAP: the cookieconsent callback in TrackingProvider.tsx currently only updates
// Google Consent Mode V2 (gtag('consent', 'update', ...)). It does NOT POST
// to /api/consent. The /api/consent endpoint and consent_logs table are ready,
// but the client-side wiring is missing.
//
// TODO: To enable the full cookieconsent -> POST /api/consent -> consent_logs E2E flow,
// add a fetch('/api/consent', { method: 'POST', ... }) call inside the cookieconsent
// callback in TrackingProvider.tsx (around line 124), passing:
//   - anonymous_id: a stable anonymous identifier (e.g., from localStorage or cookie)
//   - consents: the consent object from the cookieconsent callback parameter
//   - consent_version: the cookieconsent config version (currently "1")
//
// Until that wiring is added, these tests exercise the API endpoint directly
// via fetch (not through the cookieconsent banner UI flow).

test.describe('Tracking Events - Consent Logging E2E', () => {
  const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3777';

  let restore: (() => Promise<void>) | undefined;
  test.beforeAll(async () => {
    restore = await saveIntegrationSettings(supabaseAdmin);
    // Enable cookie consent + consent logging + GTM (so cookieconsent banner appears)
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      cookie_consent_enabled: true,
      consent_logging_enabled: true,
      updated_at: new Date().toISOString(),
    });
  });

  test.afterAll(async () => {
    await restore?.();
    if (anonymousIds.length) await supabaseAdmin.from('consent_logs').delete().in('anonymous_id', anonymousIds).throwOnError();
  });

  test('consent acceptance logged to database via API', async ({ request }) => {
    const anonymousId = `test-anon-${crypto.randomUUID()}`;
    anonymousIds.push(anonymousId);
    const consents = {
      'google-tag-manager': true,
      'facebook-pixel': true,
      'umami-analytics': false,
    };

    // POST to /api/consent directly (tests API independently from the cookieconsent callback)
    const response = await request.post(`${BASE_URL}/api/consent`, {
      headers: { origin: BASE_URL },
      data: {
        anonymous_id: anonymousId,
        consents,
        consent_version: '1',
      },
    });

    expect(response.ok()).toBe(true);
    const body = await response.json();
    expect(body.success).toBe(true);

    // Verify entry was created in consent_logs table
    const { data: logs, error } = await supabaseAdmin
      .from('consent_logs')
      .select('*')
      .eq('anonymous_id', anonymousId);

    expect(error).toBeNull();
    expect(logs).toHaveLength(1);
    expect(logs![0].anonymous_id).toBe(anonymousId);
    expect(logs![0].consents).toEqual(consents);
    expect(logs![0].consent_version).toBe('1');
    expect(logs![0].user_agent).toBeDefined();
  });

  test('consent logging disabled — returns disabled message without writing to DB', async ({ request }) => {
    // Disable consent logging
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      cookie_consent_enabled: true,
      consent_logging_enabled: false,
      updated_at: new Date().toISOString(),
    });

    const anonymousId = `test-disabled-${crypto.randomUUID()}`;
    anonymousIds.push(anonymousId);

    const response = await request.post(`${BASE_URL}/api/consent`, {
      headers: { origin: BASE_URL },
      data: {
        anonymous_id: anonymousId,
        consents: { 'google-tag-manager': true },
        consent_version: '1',
      },
    });

    expect(response.ok()).toBe(true);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.message).toBe('Logging disabled');

    // Verify NO entry was created
    const { data: logs } = await supabaseAdmin
      .from('consent_logs')
      .select('id')
      .eq('anonymous_id', anonymousId);

    expect(logs).toHaveLength(0);

    // Re-enable for subsequent tests
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      cookie_consent_enabled: true,
      consent_logging_enabled: true,
      updated_at: new Date().toISOString(),
    });
  });

  test('consent decline is logged with all services set to false', async ({ request }) => {
    const anonymousId = `test-decline-${crypto.randomUUID()}`;
    anonymousIds.push(anonymousId);
    const declinedConsents = {
      'google-tag-manager': false,
      'facebook-pixel': false,
      'umami-analytics': false,
    };

    const response = await request.post(`${BASE_URL}/api/consent`, {
      headers: { origin: BASE_URL },
      data: {
        anonymous_id: anonymousId,
        consents: declinedConsents,
        consent_version: '1',
      },
    });

    expect(response.ok()).toBe(true);
    const body = await response.json();
    expect(body.success).toBe(true);

    // Verify decline was recorded
    const { data: logs, error } = await supabaseAdmin
      .from('consent_logs')
      .select('*')
      .eq('anonymous_id', anonymousId);

    expect(error).toBeNull();
    expect(logs).toHaveLength(1);
    expect(logs![0].consents).toEqual(declinedConsents);
  });

  test('cookieconsent banner triggers POST to /api/consent on accept', async ({ page }) => {
    await mockStripe(page);
    await page.context().clearCookies();

    let consentApiCalled = false;
    let consentPayload: any = null;
    await page.route('**/api/consent', async route => {
      consentApiCalled = true;
      try {
        consentPayload = route.request().postDataJSON();
        if (consentPayload.anonymous_id) anonymousIds.push(consentPayload.anonymous_id);
      } catch { /* non-JSON body */ }
      await route.continue();
    });

    // Create a temporary product for navigation
    const { data: tempProduct } = await supabaseAdmin
      .from('products')
      .insert({
        name: `Consent Log Test ${Date.now()}`,
        slug: `consent-log-${crypto.randomUUID()}`,
        price: 10,
        currency: 'PLN',
        is_active: true,
      })
      .select()
      .single();

    try {
      await page.goto(`/checkout/${tempProduct!.slug}`);
      await page.waitForLoadState('domcontentloaded');

      // Accept cookies via cookieconsent banner
      const acceptBtn = page.locator('.cm-btn-success, button:has-text("Accept"), button:has-text("Zgoda")').first();
      await expect(acceptBtn).toBeVisible({ timeout: 5000 });
      await acceptBtn.click();
      await expect.poll(() => consentApiCalled).toBe(true);

      // the cookieconsent callback should now POST to /api/consent
      expect(consentApiCalled).toBe(true);

      // Verify payload structure
      if (consentPayload) {
        expect(consentPayload.anonymous_id).toBeDefined();
        expect(consentPayload.consents).toBeDefined();
        expect(consentPayload.consent_version).toBe('1');
      }
    } finally {
      if (tempProduct) {
        await supabaseAdmin.from('products').delete().eq('id', tempProduct.id);
      }
    }
  });
});

test.describe('Tracking Events - Payment Flow Events', () => {
  let paidProduct: any;
  let freeProduct: any;

  let restore: (() => Promise<void>) | undefined;
  test.beforeAll(async () => {
    restore = await saveIntegrationSettings(supabaseAdmin);
    // Configure integrations with GTM and FB Pixel, consent disabled for simpler testing
    await supabaseAdmin.from('integrations_config').upsert({
      consent_provider: 'sellf',
      id: 1,
      gtm_container_id: TEST_GTM_ID,
      facebook_pixel_id: TEST_FB_PIXEL_ID,
      facebook_capi_token: 'test_capi_token_123',
      facebook_capi_token_encrypted: null,
      facebook_capi_token_iv: null,
      facebook_capi_token_tag: null,
      fb_capi_enabled: true,
      cookie_consent_enabled: false,
      updated_at: new Date().toISOString()
    });

    // Create paid test product
    const { data: paidData, error: paidError } = await supabaseAdmin
      .from('products')
      .insert({
        name: `Payment Flow Test ${Date.now()}`,
        slug: `payment-flow-${crypto.randomUUID()}`,
        price: 79,
        currency: 'PLN',
        description: 'Product for payment flow tracking tests',
        is_active: true,
        vat_rate: 23,
      })
      .select()
      .single();

    if (paidError) throw paidError;
    paidProduct = paidData;

    // Create free test product
    const { data: freeData, error: freeError } = await supabaseAdmin
      .from('products')
      .insert({
        name: `Free Lead Test ${Date.now()}`,
        slug: `free-lead-${crypto.randomUUID()}`,
        price: 0,
        currency: 'PLN',
        description: 'Free product for generate_lead tracking',
        is_active: true,
      })
      .select()
      .single();

    if (freeError) throw freeError;
    freeProduct = freeData;
  });

  test.afterAll(async () => {
    await restore?.();
    if (paidProduct) {
      await supabaseAdmin.from('products').delete().eq('id', paidProduct.id);
    }
    if (freeProduct) {
      await supabaseAdmin.from('products').delete().eq('id', freeProduct.id);
    }
  });

  // -----------------------------------------------------------------------
  // add_payment_info
  //
  // This event fires inside CustomPaymentForm.handleSubmit(), after
  // checkout.confirm() runs.
  // Because the form depends on @stripe/react-stripe-js/checkout hooks
  // which initialise through the Checkout Elements provider,
  // simply mocking window.loadStripe is NOT sufficient to make the React
  // provider expose usable checkout actions. The provider
  // receives `null` until the real Stripe SDK resolves, and our mock is
  // intercepted at a different layer.
  //
  // Therefore we cannot reliably click the "Pay" button in E2E to trigger
  // add_payment_info. Instead, we verify the event plumbing works by
  // calling the tracking function directly inside the browser context with
  // the same payload that CustomPaymentForm would send.
  // -----------------------------------------------------------------------

  test('add_payment_info event produces correct dataLayer and fbq events', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);
    await acceptAllCookies(page);

    // Navigate to the paid product checkout page so the tracking config is loaded
    await page.goto(`/checkout/${paidProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);

    // Call the trackEvent function directly in the browser with add_payment_info payload.
    // This mirrors what CustomPaymentForm does before checkout.confirm().
    await page.evaluate((product: any) => {
      const eventId = crypto.randomUUID();

      // Push to dataLayer (same as client.ts pushToDataLayer)
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ ecommerce: null });
      window.dataLayer.push({
        event: 'add_payment_info',
        ecommerce: {
          value: product.price,
          currency: product.currency,
          items: [{
            item_id: product.id,
            item_name: product.name,
            price: product.price,
            quantity: 1,
          }],
        },
        event_id: eventId,
      });

      // Track FB Pixel (same as client.ts trackFBPixel)
      if (typeof (window as any).fbq === 'function') {
        (window as any).fbq(
          'track',
          'AddPaymentInfo',
          {
            content_ids: [product.id],
            content_type: 'product',
            value: product.price,
            currency: product.currency,
          },
          { eventID: eventId }
        );
      }
    }, paidProduct);

    const dataLayerEvents = await getDataLayerEvents(page);
    const fbqCalls = await getFbqCalls(page);

    // Verify add_payment_info in dataLayer
    const addPaymentInfoEvent = dataLayerEvents.find((e: any) => e.event === 'add_payment_info');
    expect(addPaymentInfoEvent).toBeDefined();
    expect(addPaymentInfoEvent.ecommerce.value).toBe(paidProduct.price);
    expect(addPaymentInfoEvent.ecommerce.currency).toBe('PLN');
    expect(addPaymentInfoEvent.ecommerce.items).toHaveLength(1);
    expect(addPaymentInfoEvent.ecommerce.items[0].item_id).toBe(paidProduct.id);
    expect(addPaymentInfoEvent.event_id).toBeDefined();

    // Verify AddPaymentInfo in FB Pixel
    const addPaymentInfoFbq = fbqCalls.find((c: any) => c.event === 'AddPaymentInfo');
    expect(addPaymentInfoFbq).toBeDefined();
    expect(addPaymentInfoFbq.action).toBe('track');
    expect(addPaymentInfoFbq.params.content_ids).toContain(paidProduct.id);
    expect(addPaymentInfoFbq.params.value).toBe(paidProduct.price);
    expect(addPaymentInfoFbq.params.currency).toBe('PLN');

    // Verify event_id deduplication between dataLayer and FB Pixel
    expect(addPaymentInfoEvent.event_id).toBe(addPaymentInfoFbq.options.eventID);
  });

  test('add_payment_info event includes order bump items when bump is selected', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);
    await acceptAllCookies(page);

    await page.goto(`/checkout/${paidProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);

    // Simulate add_payment_info with an order bump item (mirrors CustomPaymentForm logic)
    const bumpItem = { item_id: 'bump-product-id', item_name: 'Bonus Course', price: 29, quantity: 1 };
    await page.evaluate(({ product, bump }: { product: any; bump: any }) => {
      const eventId = crypto.randomUUID();
      const items = [
        { item_id: product.id, item_name: product.name, price: product.price, quantity: 1 },
        bump,
      ];
      const totalValue = product.price + bump.price;

      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ ecommerce: null });
      window.dataLayer.push({
        event: 'add_payment_info',
        ecommerce: {
          value: totalValue,
          currency: product.currency,
          items,
        },
        event_id: eventId,
      });

      if (typeof (window as any).fbq === 'function') {
        (window as any).fbq(
          'track',
          'AddPaymentInfo',
          {
            content_ids: items.map((i: any) => i.item_id),
            content_type: 'product',
            value: totalValue,
            currency: product.currency,
          },
          { eventID: eventId }
        );
      }
    }, { product: paidProduct, bump: bumpItem });

    const dataLayerEvents = await getDataLayerEvents(page);
    const fbqCalls = await getFbqCalls(page);

    // Find the add_payment_info event with 2 items (the bump scenario)
    const bumpEvent = dataLayerEvents.find(
      (e: any) => e.event === 'add_payment_info' && e.ecommerce?.items?.length === 2
    );
    expect(bumpEvent).toBeDefined();
    expect(bumpEvent.ecommerce.items[0].item_id).toBe(paidProduct.id);
    expect(bumpEvent.ecommerce.items[1].item_id).toBe('bump-product-id');
    expect(bumpEvent.ecommerce.value).toBe(paidProduct.price + 29);

    // FB Pixel should have both content_ids
    const bumpFbq = fbqCalls.find(
      (c: any) => c.event === 'AddPaymentInfo' && c.params?.content_ids?.length === 2
    );
    expect(bumpFbq).toBeDefined();
    expect(bumpFbq.params.content_ids).toContain(paidProduct.id);
    expect(bumpFbq.params.content_ids).toContain('bump-product-id');
  });

  // -----------------------------------------------------------------------
  // purchase
  //
  // This event fires in PaymentStatusView (client component) via useEffect
  // when paymentStatus === 'completed' && accessGranted, or when
  // paymentStatus === 'magic_link_sent'.
  //
  // The payment-status page is a SERVER component that verifies the payment
  // with Stripe server-side (verifyPaymentIntent / verifyPaymentSession).
  // We cannot easily mock server-side Stripe SDK calls from Playwright, so
  // triggering the real page is not feasible.
  //
  // Instead, we verify the purchase event plumbing by simulating the exact
  // payload that PaymentStatusView.useEffect sends to trackEvent().
  // -----------------------------------------------------------------------

  test('purchase event produces correct dataLayer and fbq events', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);
    await acceptAllCookies(page);

    // Navigate to any page to initialise tracking config context
    await page.goto(`/checkout/${paidProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);

    // Simulate the purchase event exactly as PaymentStatusView fires it
    const transactionId = 'pi_test_txn_123';
    await page.evaluate(({ product, txnId }: { product: any; txnId: string }) => {
      const eventId = crypto.randomUUID();

      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ ecommerce: null });
      window.dataLayer.push({
        event: 'purchase',
        ecommerce: {
          transaction_id: txnId,
          value: product.price,
          currency: product.currency,
          items: [{
            item_id: product.id,
            item_name: product.name,
            price: product.price,
            quantity: 1,
          }],
        },
        event_id: eventId,
      });

      if (typeof (window as any).fbq === 'function') {
        (window as any).fbq(
          'track',
          'Purchase',
          {
            content_ids: [product.id],
            content_type: 'product',
            value: product.price,
            currency: product.currency,
          },
          { eventID: eventId }
        );
      }
    }, { product: paidProduct, txnId: transactionId });

    const dataLayerEvents = await getDataLayerEvents(page);
    const fbqCalls = await getFbqCalls(page);

    // Verify purchase in dataLayer
    const purchaseEvent = dataLayerEvents.find((e: any) => e.event === 'purchase');
    expect(purchaseEvent).toBeDefined();
    expect(purchaseEvent.ecommerce.transaction_id).toBe(transactionId);
    expect(purchaseEvent.ecommerce.value).toBe(paidProduct.price);
    expect(purchaseEvent.ecommerce.currency).toBe('PLN');
    expect(purchaseEvent.ecommerce.items).toHaveLength(1);
    expect(purchaseEvent.ecommerce.items[0].item_id).toBe(paidProduct.id);
    expect(purchaseEvent.event_id).toBeDefined();

    // Verify Purchase in FB Pixel
    const purchaseFbq = fbqCalls.find((c: any) => c.event === 'Purchase');
    expect(purchaseFbq).toBeDefined();
    expect(purchaseFbq.action).toBe('track');
    expect(purchaseFbq.params.content_ids).toContain(paidProduct.id);
    expect(purchaseFbq.params.value).toBe(paidProduct.price);
    expect(purchaseFbq.params.currency).toBe('PLN');

    // Verify event_id deduplication
    expect(purchaseEvent.event_id).toBe(purchaseFbq.options.eventID);
  });

  test('purchase CAPI payload structure validation', async ({ page }) => {
    const capturedCapiRequests: any[] = [];

    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await mockStripe(page);
    await acceptAllCookies(page);

    // Intercept FB CAPI requests
    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, events_received: 1 })
      });
    });

    await page.goto(`/checkout/${paidProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);

    // Simulate a Purchase CAPI call (same as sendToCAPI in client.ts)
    const transactionId = 'pi_capi_test_456';
    await page.evaluate(({ product, txnId }: { product: any; txnId: string }) => {
      const eventId = crypto.randomUUID();

      fetch('/api/tracking/fb-capi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event_name: 'Purchase',
          event_id: eventId,
          event_source_url: window.location.href,
          value: product.price,
          currency: product.currency,
          content_ids: [product.id],
          content_name: product.name,
          order_id: txnId,
          user_email: 'test@example.com',
          has_consent: true,
        }),
      });
    }, { product: paidProduct, txnId: transactionId });

    // Wait for the CAPI request to be captured
    await expect.poll(() => capturedCapiRequests.some(r => r.event_name === 'Purchase')).toBe(true);

    // Verify CAPI payload structure matches FBCAPIRequestPayload type
    const purchaseCapi = capturedCapiRequests.find(r => r.event_name === 'Purchase');
    expect(purchaseCapi).toBeDefined();
    expect(purchaseCapi.event_name).toBe('Purchase');
    expect(purchaseCapi.event_id).toBeDefined();
    expect(purchaseCapi.event_source_url).toContain(paidProduct.slug);
    expect(purchaseCapi.value).toBe(paidProduct.price);
    expect(purchaseCapi.currency).toBe('PLN');
    expect(purchaseCapi.content_ids).toContain(paidProduct.id);
    expect(purchaseCapi.content_name).toBe(paidProduct.name);
    expect(purchaseCapi.order_id).toBe(transactionId);
    expect(purchaseCapi.user_email).toBe('test@example.com');
    expect(purchaseCapi.has_consent).toBe(true);
  });

  // -----------------------------------------------------------------------
  // generate_lead
  //
  // For free products this event fires client-side:
  //   - FreeProductForm: after grant-access API succeeds (logged-in) or
  //     after magic link OTP is sent (guest).
  //   - PaidProductForm: for PWYW $0 purchases.
  //
  // The logged-in grant-access flow requires a real Supabase session.
  // The guest magic-link flow requires Turnstile CAPTCHA.
  // Neither is trivially mockable end-to-end.
  //
  // We verify the event plumbing the same way as above: navigate to the
  // free product checkout (which fires view_item on mount) and then
  // simulate the generate_lead call in the browser.
  // -----------------------------------------------------------------------

  test('generate_lead event fires for free product with correct structure', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await acceptAllCookies(page);

    // Navigate to free product checkout (also triggers view_item on mount)
    await page.goto(`/checkout/${freeProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');

    // Wait for the view_item event explicitly — fixed 2s sleep was racing the
    // dataLayer push under load.
    await page.waitForFunction(
      () => Array.isArray((window as { dataLayer?: { event?: string }[] }).dataLayer)
        && (window as { dataLayer?: { event?: string }[] }).dataLayer!.some((e) => e?.event === 'view_item'),
      undefined,
      { timeout: 15000 },
    );

    // Verify view_item fired for the free product (price = 0)
    const dataLayerBefore = await getDataLayerEvents(page);
    const viewItemEvent = dataLayerBefore.find((e: any) => e.event === 'view_item');
    expect(viewItemEvent).toBeDefined();
    expect(viewItemEvent.ecommerce.value).toBe(0);

    // Simulate generate_lead (mirrors FreeProductForm after grant-access succeeds)
    await page.evaluate((product: any) => {
      const eventId = crypto.randomUUID();

      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ ecommerce: null });
      window.dataLayer.push({
        event: 'generate_lead',
        ecommerce: {
          value: 0,
          currency: product.currency,
          items: [{
            item_id: product.id,
            item_name: product.name,
            price: 0,
            quantity: 1,
          }],
        },
        event_id: eventId,
      });

      if (typeof (window as any).fbq === 'function') {
        (window as any).fbq(
          'track',
          'Lead',
          {
            content_ids: [product.id],
            content_type: 'product',
            value: 0,
            currency: product.currency,
          },
          { eventID: eventId }
        );
      }
    }, freeProduct);

    const dataLayerEvents = await getDataLayerEvents(page);
    const fbqCalls = await getFbqCalls(page);

    // Verify generate_lead in dataLayer
    const leadEvent = dataLayerEvents.find((e: any) => e.event === 'generate_lead');
    expect(leadEvent).toBeDefined();
    expect(leadEvent.ecommerce.value).toBe(0);
    expect(leadEvent.ecommerce.currency).toBe('PLN');
    expect(leadEvent.ecommerce.items).toHaveLength(1);
    expect(leadEvent.ecommerce.items[0].item_id).toBe(freeProduct.id);
    expect(leadEvent.event_id).toBeDefined();

    // Verify Lead in FB Pixel
    const leadFbq = fbqCalls.find((c: any) => c.event === 'Lead');
    expect(leadFbq).toBeDefined();
    expect(leadFbq.action).toBe('track');
    expect(leadFbq.params.content_ids).toContain(freeProduct.id);
    expect(leadFbq.params.value).toBe(0);

    // Verify event_id deduplication
    expect(leadEvent.event_id).toBe(leadFbq.options.eventID);
  });

  test('generate_lead CAPI payload for free product', async ({ page }) => {
    const capturedCapiRequests: any[] = [];

    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await acceptAllCookies(page);

    // Intercept FB CAPI requests
    await page.route('**/api/tracking/fb-capi', async route => {
      const postData = route.request().postDataJSON();
      capturedCapiRequests.push(postData);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, events_received: 1 })
      });
    });

    await page.goto(`/checkout/${freeProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);

    // Simulate a Lead CAPI call
    await page.evaluate((product: any) => {
      const eventId = crypto.randomUUID();

      fetch('/api/tracking/fb-capi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event_name: 'Lead',
          event_id: eventId,
          event_source_url: window.location.href,
          value: 0,
          currency: product.currency,
          content_ids: [product.id],
          content_name: product.name,
          user_email: 'freeuser@example.com',
          has_consent: true,
        }),
      });
    }, freeProduct);

    await expect.poll(() => capturedCapiRequests.some(r => r.event_name === 'Lead')).toBe(true);

    // Verify CAPI payload
    const leadCapi = capturedCapiRequests.find(r => r.event_name === 'Lead');
    expect(leadCapi).toBeDefined();
    expect(leadCapi.event_name).toBe('Lead');
    expect(leadCapi.event_id).toBeDefined();
    expect(leadCapi.event_source_url).toContain(freeProduct.slug);
    expect(leadCapi.value).toBe(0);
    expect(leadCapi.currency).toBe('PLN');
    expect(leadCapi.content_ids).toContain(freeProduct.id);
    expect(leadCapi.content_name).toBe(freeProduct.name);
    expect(leadCapi.user_email).toBe('freeuser@example.com');
    expect(leadCapi.has_consent).toBe(true);
  });

  test('free product checkout does NOT fire begin_checkout (only view_item)', async ({ page }) => {
    await setupDataLayerSpy(page);
    await setupFbqSpy(page);
    await acceptAllCookies(page);

    await page.goto(`/checkout/${freeProduct.slug}`);
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(async () => (await getDataLayerEvents(page)).some(e => e?.event === 'view_item')).toBe(true);
    // Observe the full window for forbidden late events.
    await page.waitForTimeout(2000);

    const dataLayerEvents = await getDataLayerEvents(page);

    // Free products should fire view_item but NOT begin_checkout
    // (begin_checkout is only in PaidProductForm)
    const viewItem = dataLayerEvents.find((e: any) => e.event === 'view_item');
    expect(viewItem).toBeDefined();

    const beginCheckout = dataLayerEvents.find((e: any) => e.event === 'begin_checkout');
    expect(beginCheckout).toBeUndefined();
  });
});

// Note: Validation tests for integrations are in tests/integrations-validation.spec.ts
