import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  checkRateLimit: vi.fn(),
  checkRateLimitForIdentifier: vi.fn(),
  createCheckoutSession: vi.fn(),
  hasRateLimitSlot: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: mocks.createAdminClient,
}));

// Taking over an earlier embed session is tested on the real database in tests/unit/holds.
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({}) }));
vi.mock('@/lib/checkout/holds', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/checkout/holds')>(),
  takeOverHolds: vi.fn(async () => undefined),
}));
vi.mock('@/lib/rate-limiting', () => ({
  checkRateLimit: mocks.checkRateLimit,
  checkRateLimitForIdentifier: mocks.checkRateLimitForIdentifier,
  getRateLimitIdentifier: vi.fn().mockResolvedValue('ip:203.0.113.9'),
  hasRateLimitSlot: mocks.hasRateLimitSlot,
}));

vi.mock('@/lib/services/checkout', () => ({
  CheckoutService: vi.fn().mockImplementation(function () {
    return {
      createCheckoutSession: mocks.createCheckoutSession,
    };
  }),
}));

import { POST } from '@/app/api/embed/checkout-session/route';
import { CheckoutError, CheckoutErrorType } from '@/types/checkout';

const product = {
  id: 'product-1',
  slug: 'kurs-ai',
  name: 'Kurs AI',
  price: 9900,
  currency: 'PLN',
  is_active: true,
  available_from: null,
  available_until: null,
  product_type: 'one_time',
  embed_enabled: true,
  seller_id: 'seller-1',
};

function makeDbMock(overrides: {
  allowedOrigins?: string[];
  product?: (typeof product & { checkout_profile?: unknown; event_mode?: boolean }) | null;
} = {}) {
  const allowedOrigins = overrides.allowedOrigins ?? ['https://landing.example.com'];
  const selectedProduct = overrides.product === undefined ? product : overrides.product;

  return {
    rpc: vi.fn().mockResolvedValue({ error: null }),
    from: vi.fn((table: string) => {
      if (table === 'seller_embed_settings') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { allowed_embed_origins: allowedOrigins },
                error: null,
              }),
            }),
            limit: vi.fn().mockResolvedValue({
              data: [{ allowed_embed_origins: allowedOrigins }],
              error: null,
            }),
          }),
        };
      }

      if (table === 'products') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: selectedProduct,
                error: null,
              }),
            }),
          }),
        };
      }

      if (table === 'embed_checkout_log') {
        return {
          insert: vi.fn().mockResolvedValue({ error: null }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    }),
  };
}

function makeRequest(body: unknown, origin?: string): Request {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (origin) headers.set('Origin', origin);

  return new Request('http://localhost/api/embed/checkout-session', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('SITE_URL', 'https://sellf.example.com');
  for (const key of ['SELLF_EMBED_ALLOWED_ORIGINS', 'NEXT_PUBLIC_TURNSTILE_TEST_MODE', 'CLOUDFLARE_TURNSTILE_SITE_KEY',
    'NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY', 'CLOUDFLARE_TURNSTILE_SECRET_KEY', 'ALTCHA_HMAC_KEY']) {
    vi.stubEnv(key, undefined);
  }
  mocks.createAdminClient.mockReturnValue(makeDbMock());
  mocks.checkRateLimit.mockResolvedValue(true);
  mocks.checkRateLimitForIdentifier.mockResolvedValue(true);
  mocks.hasRateLimitSlot.mockResolvedValue(true);
  mocks.createCheckoutSession.mockResolvedValue({
    clientSecret: 'cs_test_secret',
    sessionId: 'cs_test_session',
  });
});

afterEach(() => vi.unstubAllEnvs());

describe('POST /api/embed/checkout-session', () => {
  it('rejects buyer-supplied payment mode and tax code before session creation', async () => {
    const response = await POST(makeRequest({
      productSlug: product.slug, sales_mode: 'managed', stripe_tax_code: 'txcd_20060158',
    }, 'https://landing.example.com'));
    expect(response.status).toBe(400);
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('directs a paid event without a checkout profile to the product page before creating a session', async () => {
    mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, event_mode: true, price: 99 } }));
    const response = await POST(makeRequest({ productSlug: product.slug }, 'https://landing.example.com'));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: 'STANDARD_CHECKOUT_REQUIRED', productUrl: 'https://sellf.example.com/en/p/kurs-ai',
      error: 'This product requires the standard checkout. Open the product page to continue.',
    });
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it.each(['pl', 'en', 'de', null, 42, {}, undefined])('passes the supported session locale for %j', async locale => {
    const response = await POST(makeRequest({ productSlug: 'kurs-ai', locale }, 'https://landing.example.com'));
    expect(response.status).toBe(200);
    expect(mocks.createCheckoutSession).toHaveBeenCalledWith(
      expect.any(Object), `https://sellf.example.com${locale === 'pl' || locale === 'en' ? `/${locale}` : ''}/p/kurs-ai/payment-status?session_id={CHECKOUT_SESSION_ID}`, undefined,
      { embedSessionId: expect.any(String), attributionRef: expect.any(String), locale: locale === 'pl' || locale === 'en' ? locale : 'auto' },
    );
  });

  it('answers 422 AMOUNT_BELOW_MINIMUM for a legacy price under the Stripe minimum, before captcha or Stripe (W146 B6)', async () => {
    mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, price: 0.49, currency: 'USD' } }));
    const response = await POST(makeRequest({ productSlug: 'kurs-ai' }, 'https://landing.example.com'));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'AMOUNT_BELOW_MINIMUM' });
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://landing.example.com');
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('tells the loader when a coupon discount stopped at the minimum payment (W146 B6)', async () => {
    mocks.createCheckoutSession.mockResolvedValueOnce({ clientSecret: 'cs_test_secret', sessionId: 'cs_test_session', minimumApplied: true });
    mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, price: 2, currency: 'PLN' } }));
    const response = await POST(makeRequest({ productSlug: 'kurs-ai', couponCode: 'W150P80' }, 'https://landing.example.com'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ kind: 'paid', minimumApplied: true, minimumAmount: 2, product: { currency: 'PLN' } });
  });

  it('gives rejected codes the same hourly total as the shop checkout', async () => {
    const spent = new Map<string, number>();
    const key = (action: string, id: string) => `${action} ${id}`;
    mocks.hasRateLimitSlot.mockImplementation(async (action: string, max: number, _w: number, id: string) => (spent.get(key(action, id)) ?? 0) < max);
    mocks.checkRateLimitForIdentifier.mockImplementation(async (action: string, max: number, _w: number, id: string) => {
      spent.set(key(action, id), (spent.get(key(action, id)) ?? 0) + 1);
      return spent.get(key(action, id))! <= max;
    });
    mocks.createCheckoutSession.mockRejectedValue(new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, 'no', 400, 'COUPON_REJECTED'));
    const attempt = async (couponCode: string) => (await POST(makeRequest({ productSlug: 'kurs-ai', couponCode }, 'https://landing.example.com'))).status;
    for (let i = 0; i < 30; i++) expect(await attempt(`WRONG${i}`)).toBe(400);
    expect(await attempt('WRONG30')).toBe(429);
    expect(mocks.createCheckoutSession).toHaveBeenCalledTimes(30);
  });

  it('requires an explicitly allowed request origin', async () => {
    const response = await POST(makeRequest({ productSlug: 'kurs-ai' }));

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('does not create a Stripe session for an unlisted origin', async () => {
    const response = await POST(
      makeRequest({ productSlug: 'kurs-ai' }, 'https://evil.example.com'),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('creates a session from product slug without trusting redirect fields from the embed body', async () => {
    const response = await POST(
      makeRequest({ productSlug: 'kurs-ai', email: 'buyer@example.com' }, 'https://landing.example.com'),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://landing.example.com');
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(payload).toMatchObject({
      clientSecret: 'cs_test_secret',
      sessionId: 'cs_test_session',
    });
    expect(mocks.createCheckoutSession).toHaveBeenCalledWith(
      { productId: 'product-1', email: 'buyer@example.com' },
      'https://sellf.example.com/p/kurs-ai/payment-status?session_id={CHECKOUT_SESSION_ID}',
      undefined,
      { embedSessionId: expect.any(String), attributionRef: expect.any(String), locale: 'auto' },
    );
  });

  it('hands the seller-page purchase source to the order snapshot under the Stripe session @J172', async () => {
    const db = makeDbMock();
    mocks.createAdminClient.mockReturnValue(db);
    const attribution = { v: 1, consent: 'none', mode: 'url', last: { source: 'listmonk', medium: 'email', campaign: 'mail-05' } };
    const response = await POST(makeRequest({ productSlug: 'kurs-ai', attribution }, 'https://landing.example.com'));
    expect(response.status).toBe(200);
    expect(db.rpc).toHaveBeenCalledWith('store_checkout_attribution', expect.objectContaining({
      p_ref: 'cs_test_session',
      p_payload: expect.objectContaining({ last: expect.objectContaining({ source: 'listmonk', campaign: 'mail-05' }) }),
    }));
  });

  describe('coupon codes', () => {
    const origin = 'https://landing.example.com';

    it.each(['SAVE20', ' save20 ', '\tsave20\r\n'])('passes the normalized coupon to checkout: %j', async couponCode => {
      const response = await POST(
        makeRequest({ productSlug: 'kurs-ai', couponCode }, origin),
      );

      expect(response.status).toBe(200);
      expect(mocks.createCheckoutSession).toHaveBeenCalledWith(
        { productId: 'product-1', couponCode: 'SAVE20' },
        'https://sellf.example.com/p/kurs-ai/payment-status?session_id={CHECKOUT_SESSION_ID}',
        undefined,
        { embedSessionId: expect.any(String), attributionRef: expect.any(String), locale: 'auto' },
      );
    });

    // Same rule as /api/coupons/verify (W148-11): a valid code re-sent on every embed load
    // never spends the per-code budget; only rejected codes do.
    it('spends no attempt on a valid code @J311', async () => {
      mocks.checkRateLimitForIdentifier.mockResolvedValue(false);

      const response = await POST(
        makeRequest({ productSlug: 'kurs-ai', couponCode: '\t save20 \n' }, origin),
      );

      expect(response.status).toBe(200);
      expect(mocks.createCheckoutSession).toHaveBeenCalled();
      expect(mocks.checkRateLimitForIdentifier).not.toHaveBeenCalled();
    });

    it('counts a rejected code per code and client and answers 429 once that budget is spent @J311', async () => {
      mocks.checkRateLimitForIdentifier.mockResolvedValue(false);
      mocks.createCheckoutSession.mockRejectedValue(
        new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, 'Invalid code', 400, 'COUPON_REJECTED'),
      );

      const response = await POST(
        makeRequest({ productSlug: 'kurs-ai', couponCode: '\t save20 \n' }, origin),
      );

      expect(response.status).toBe(429);
      expect(mocks.checkRateLimitForIdentifier).toHaveBeenCalledWith(
        'coupon_verify_code',
        5,
        60,
        'code:SAVE20:ip:203.0.113.9',
      );
    });

    it('returns the rejection while the per-code budget lasts', async () => {
      mocks.createCheckoutSession.mockRejectedValue(
        new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, 'Invalid code', 400, 'COUPON_REJECTED'),
      );

      const response = await POST(makeRequest({ productSlug: 'kurs-ai', couponCode: 'NOPE' }, origin));

      expect(response.status).toBe(400);
      // One per code and one in the hourly total of rejected codes.
      expect(mocks.checkRateLimitForIdentifier.mock.calls.map(([action]) => action)).toEqual(['coupon_verify_code', 'coupon_checkout_rejected']);
    });

    it('does not apply the per-code throttle when no coupon is sent', async () => {
      await POST(makeRequest({ productSlug: 'kurs-ai' }, origin));

      expect(mocks.checkRateLimitForIdentifier).not.toHaveBeenCalled();
    });

    it('returns the validation error for an invalid coupon with CORS headers', async () => {
      mocks.createCheckoutSession.mockRejectedValue(
        new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, 'Invalid coupon code', 400),
      );

      const response = await POST(
        makeRequest({ productSlug: 'kurs-ai', couponCode: 'NOPE' }, origin),
      );
      const payload = await response.json();

      expect(response.status).toBe(400);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(payload).toEqual({ error: 'Invalid coupon code', type: CheckoutErrorType.VALIDATION_ERROR });
    });
  });

  it('returns env origins when DB seller_embed_settings is empty', async () => {
    process.env.SELLF_EMBED_ALLOWED_ORIGINS = 'https://env-landing.example.com';
    mocks.createAdminClient.mockReturnValue(makeDbMock({ allowedOrigins: [] }));

    const response = await POST(
      makeRequest({ productSlug: 'kurs-ai' }, 'https://env-landing.example.com'),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://env-landing.example.com');
    expect(mocks.createCheckoutSession).toHaveBeenCalled();
  });

  it('uses DB origins before env origins', async () => {
    process.env.SELLF_EMBED_ALLOWED_ORIGINS = 'https://env-landing.example.com';
    mocks.createAdminClient.mockReturnValue(makeDbMock({ allowedOrigins: ['https://db-landing.example.com'] }));

    const dbOriginResponse = await POST(
      makeRequest({ productSlug: 'kurs-ai' }, 'https://db-landing.example.com'),
    );
    const envOriginResponse = await POST(
      makeRequest({ productSlug: 'kurs-ai' }, 'https://env-landing.example.com'),
    );

    expect(dbOriginResponse.status).toBe(200);
    expect(dbOriginResponse.headers.get('Access-Control-Allow-Origin')).toBe('https://db-landing.example.com');
    expect(envOriginResponse.status).toBe(403);
    expect(envOriginResponse.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('returns 403 when both DB and env origins are empty', async () => {
    mocks.createAdminClient.mockReturnValue(makeDbMock({ allowedOrigins: [] }));

    const response = await POST(
      makeRequest({ productSlug: 'kurs-ai' }, 'https://landing.example.com'),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('rejects unsafe fields before creating a Stripe session', async () => {
    const response = await POST(
      makeRequest(
        { productSlug: 'kurs-ai', successUrl: 'https://evil.example.com/after-pay' },
        'https://landing.example.com',
      ),
    );

    expect(response.status).toBe(400);
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  // Dispatcher behavior: the same endpoint handles both paid and free products.
  // The SDK no longer reads data-sellf-mode — it discriminates on `kind`.
  describe('dispatcher response shape', () => {
    it('returns kind:"paid" with clientSecret for paid products', async () => {
      const response = await POST(
        makeRequest({ productSlug: 'kurs-ai' }, 'https://landing.example.com'),
      );
      const payload = await response.json();

      expect(response.status).toBe(200);
      expect(payload.kind).toBe('paid');
      expect(payload.clientSecret).toBe('cs_test_secret');
      expect(payload.sessionId).toBe('cs_test_session');
    });

    it('returns kind:"free" without creating a Stripe session when price is 0', async () => {
      const freeProduct = { ...product, price: 0 };
      mocks.createAdminClient.mockReturnValue(makeDbMock({ product: freeProduct }));

      const response = await POST(
        makeRequest({ productSlug: 'kurs-ai' }, 'https://landing.example.com'),
      );
      const payload = await response.json();

      expect(response.status).toBe(200);
      expect(payload.kind).toBe('free');
      expect(payload.product).toMatchObject({ slug: 'kurs-ai', name: 'Kurs AI', price: 0 });
      expect(payload).not.toHaveProperty('clientSecret');
      // Free flow does not hit Stripe — completion goes through /api/embed/free-access
      expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
    });

    it('includes captcha config on free response so the SDK can render Turnstile', async () => {
      process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY = 'turnstile-test-key';
      process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY = 'turnstile-secret';
      const freeProduct = { ...product, price: 0 };
      mocks.createAdminClient.mockReturnValue(makeDbMock({ product: freeProduct }));

      const response = await POST(
        makeRequest({ productSlug: 'kurs-ai' }, 'https://landing.example.com'),
      );
      const payload = await response.json();

      expect(payload.kind).toBe('free');
      expect(payload.captcha).toMatchObject({
        provider: 'turnstile',
        siteKey: 'turnstile-test-key',
      });
      expect(payload.captcha.scriptUrl).toContain('challenges.cloudflare.com');
      expect(payload).not.toHaveProperty('captchaSiteKey');
    });

    it('includes ALTCHA captcha config on free response when only ALTCHA is configured', async () => {
      process.env.ALTCHA_HMAC_KEY = 'hmac-key';
      const freeProduct = { ...product, price: 0 };
      mocks.createAdminClient.mockReturnValue(makeDbMock({ product: freeProduct }));

      const response = await POST(
        makeRequest({ productSlug: 'kurs-ai' }, 'https://landing.example.com'),
      );
      const payload = await response.json();

      expect(payload.kind).toBe('free');
      expect(payload.captcha).toMatchObject({
        provider: 'altcha',
        siteKey: null,
        widgetTag: 'altcha-widget',
        challengeUrl: '/api/captcha/challenge',
      });
      expect(payload.captcha.scriptUrl).toContain('altcha');
    });
  });
});


describe('embed error response origins', () => {
  it.each(['https://landing.example.com', 'https://other.example.com'])('keeps validation errors readable only for the allowed origin: %s', async (origin) => {
    const response = await POST(makeRequest({ productSlug: 'kurs-ai', couponCode: 'W82 CODE' }, origin));
    expect(response.status).toBe(400);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin === 'https://landing.example.com' ? origin : null);
  });
  it('keeps malformed JSON readable using the product query', async () => {
    const response = await POST(new Request('http://localhost/api/embed/checkout-session?productSlug=kurs-ai', {
      method: 'POST', headers: { Origin: 'https://landing.example.com', 'Content-Type': 'application/json' }, body: '{',
    }));
    expect(response.status).toBe(400);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://landing.example.com');
  });
  it.each([404, 429])('includes CORS for a %s response', async (status) => {
    if (status === 404) mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, is_active: false } }));
    else mocks.checkRateLimit.mockImplementation(async action => action !== 'embed_checkout_session');
    const response = await POST(makeRequest({ productSlug: 'kurs-ai', email: 'buyer@example.com' }, 'https://landing.example.com'));
    expect(response.status).toBe(status);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://landing.example.com');
  });
});

it.each([
  ...['hidden', 'checkout', 'product_page'].map(mode => ({ modules: [{ id: 'quantity', min: 2, max: 3, mode }] })),
  { modules: [{ id: 'quantity', min: 1, max: 3, mode: 'product_page' }] },
  { modules: [{ id: 'quantity', min: 1, max: 0, mode: 'checkout' }] },
  { modules: [{ id: 'quantity', min: 1, max: 3, mode: 'checkout' }, { id: 'participants', required: true, prefill_from_buyer: false }] },
])('directs profile $modules to standard checkout before creating a session', async ({ modules }) => {
  mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, checkout_profile: { v: 1, modules } } }));
  const response = await POST(makeRequest({ productSlug: product.slug }, 'https://landing.example.com'));
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ code: 'STANDARD_CHECKOUT_REQUIRED', productUrl: 'https://sellf.example.com/en/p/kurs-ai' });
  expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
});

it.each([
  [{ id: 'buyer', types: ['organization'] }], [{ id: 'phone', required: true }],
  [{ id: 'buyer', types: ['organization'] }, { id: 'recipient', for: ['organization'] }],
  [{ id: 'quantity', min: 1, max: 5, mode: 'checkout' }],
  [{ id: 'quantity', min: 1, max: 5, mode: 'hidden' }],
  [{ id: 'quantity', min: 1, max: 1, mode: 'hidden' }],
  [{ id: 'quantity', min: 1, max: 1, mode: 'product_page' }],
])('keeps selling one unit with compatible modules %j', async (...modules) => {
  mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, checkout_profile: { v: 1, modules } } }));
  const response = await POST(makeRequest({ productSlug: product.slug }, 'https://landing.example.com'));
  expect(response.status).toBe(200);
  expect(mocks.createCheckoutSession).toHaveBeenCalled();
});

it('keeps the product link and refusal log if the profile changes during session preparation', async () => {
  const db = makeDbMock();
  const insert = vi.fn().mockResolvedValue({ error: null });
  const from = db.from.getMockImplementation()!;
  db.from.mockImplementation((table: string) => table === 'embed_checkout_log' ? { insert } as ReturnType<typeof from> : from(table));
  mocks.createAdminClient.mockReturnValue(db);
  mocks.createCheckoutSession.mockRejectedValue(new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, 'Standard checkout required', 422, 'STANDARD_CHECKOUT_REQUIRED'));
  const response = await POST(makeRequest({ productSlug: product.slug, locale: 'pl' }, 'https://landing.example.com'));
  expect(await response.json()).toMatchObject({ code: 'STANDARD_CHECKOUT_REQUIRED', productUrl: 'https://sellf.example.com/pl/p/kurs-ai' });
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ status: 'standard_checkout_required' }));
});

it('requires event profile data even when the base price is zero', async () => {
  mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, price: 0, event_mode: true, checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 2, max: 3, mode: 'checkout' }] } } }));
  expect((await POST(makeRequest({ productSlug: product.slug }, 'https://landing.example.com'))).status).toBe(422);
});

describe('POST /api/embed/checkout-session — products the embed does not sell itself', () => {
  it.each([
    ['pay-what-you-want, price 0, minimum 1', { price: 0, allow_custom_price: true, custom_price_min: 1 }],
    ['pay-what-you-want, price under its minimum', { price: 3, allow_custom_price: true, custom_price_min: 5 }],
    ['event with price 0', { price: 0, event_mode: true }],
    ['event with a price', { price: 100, event_mode: true }],
  ])('%s: asks for the product page', async (_name, fields) => {
    mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, ...fields } }));
    const response = await POST(makeRequest({ productSlug: 'kurs-ai', turnstileToken: 'tok' }, 'https://landing.example.com'));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'STANDARD_CHECKOUT_REQUIRED' });
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });
});

it('preserves the localized terms refusal with a link to the product', async () => {
  mocks.createCheckoutSession.mockRejectedValueOnce(new CheckoutError(CheckoutErrorType.VALIDATION_ERROR,
    'Zaakceptuj regulamin na stronie produktu.', 422, 'STANDARD_CHECKOUT_REQUIRED'));
  const response = await POST(makeRequest({ productSlug: product.slug, locale: 'pl' }, 'https://landing.example.com'));
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ code: 'STANDARD_CHECKOUT_REQUIRED',
    error: 'Zaakceptuj regulamin na stronie produktu.', productUrl: 'https://sellf.example.com/pl/p/kurs-ai' });
});
