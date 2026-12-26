import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  checkRateLimit: vi.fn(),
  requestMagicLink: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@/lib/rate-limiting', () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

vi.mock('@/lib/auth/magic-link/request', () => ({
  requestMagicLink: mocks.requestMagicLink,
}));

import { POST } from '@/app/api/embed/free-access/route';

const product = {
  id: 'product-free',
  slug: 'free-guide',
  name: 'Free Guide',
  price: 0,
  is_active: true,
  available_from: null,
  available_until: null,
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

  return new Request('http://localhost/api/embed/free-access', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_BASE_URL = 'https://sellf.example.com';
  delete process.env.SELLF_EMBED_ALLOWED_ORIGINS;
  mocks.createAdminClient.mockReturnValue(makeDbMock());
  mocks.checkRateLimit.mockResolvedValue(true);
  mocks.requestMagicLink.mockResolvedValue({ ok: true });
});

describe('POST /api/embed/free-access', () => {
  it('requires an explicitly allowed request origin', async () => {
    const response = await POST(makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }));

    expect(response.status).toBe(403);
    expect(mocks.requestMagicLink).not.toHaveBeenCalled();
  });

  it('sends via the shared magic-link gateway, not the delivery primitive directly', async () => {
    const response = await POST(
      makeRequest(
        { productSlug: 'free-guide', email: 'lead@example.com', turnstileToken: 'tok-abc' },
        'https://landing.example.com',
      ),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://landing.example.com');
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(payload.success).toBe(true);
    expect(mocks.requestMagicLink).toHaveBeenCalledWith({
      flow: 'free_product',
      productSlug: 'free-guide',
      email: 'lead@example.com',
      captchaToken: 'tok-abc',
    });
  });

  it('returns env origins when DB seller_embed_settings is empty', async () => {
    process.env.SELLF_EMBED_ALLOWED_ORIGINS = 'https://env-landing.example.com';
    mocks.createAdminClient.mockReturnValue(makeDbMock({ allowedOrigins: [] }));

    const response = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://env-landing.example.com'),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://env-landing.example.com');
    expect(mocks.requestMagicLink).toHaveBeenCalled();
  });

  it('uses DB origins before env origins', async () => {
    process.env.SELLF_EMBED_ALLOWED_ORIGINS = 'https://env-landing.example.com';
    mocks.createAdminClient.mockReturnValue(makeDbMock({ allowedOrigins: ['https://db-landing.example.com'] }));

    const dbOriginResponse = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://db-landing.example.com'),
    );
    const envOriginResponse = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://env-landing.example.com'),
    );

    expect(dbOriginResponse.status).toBe(200);
    expect(dbOriginResponse.headers.get('Access-Control-Allow-Origin')).toBe('https://db-landing.example.com');
    expect(envOriginResponse.status).toBe(403);
    expect(envOriginResponse.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('returns 403 when both DB and env origins are empty', async () => {
    mocks.createAdminClient.mockReturnValue(makeDbMock({ allowedOrigins: [] }));

    const response = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://landing.example.com'),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(mocks.requestMagicLink).not.toHaveBeenCalled();
  });

  it('rejects paid products on the free access route', async () => {
    mocks.createAdminClient.mockReturnValue(
      makeDbMock({ product: { ...product, price: 9900 } }),
    );

    const response = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://landing.example.com'),
    );

    expect(response.status).toBe(404);
    expect(mocks.requestMagicLink).not.toHaveBeenCalled();
  });

  it('silently accepts honeypot submissions without sending a magic link', async () => {
    const response = await POST(
      makeRequest(
        { productSlug: 'free-guide', email: 'lead@example.com', website: 'https://spam.example' },
        'https://landing.example.com',
      ),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.success).toBe(true);
    expect(mocks.requestMagicLink).not.toHaveBeenCalled();
  });

  it('maps a demo gateway result to 403 with CORS headers', async () => {
    mocks.requestMagicLink.mockResolvedValue({ ok: false, code: 'demo_mode' });
    const response = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://landing.example.com'),
    );
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('demo_mode');
    expect(response.headers.get('access-control-allow-origin')).toBe('https://landing.example.com');
  });

  it('maps a captcha_failed gateway result to 400', async () => {
    mocks.requestMagicLink.mockResolvedValue({ ok: false, code: 'captcha_failed' });

    const response = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://landing.example.com'),
    );

    expect(response.status).toBe(400);
  });

  it('maps an invalid_email gateway result to 400', async () => {
    mocks.requestMagicLink.mockResolvedValue({ ok: false, code: 'invalid_email' });

    const response = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://landing.example.com'),
    );

    expect(response.status).toBe(400);
  });

  it('maps a rate-limited gateway result to 429', async () => {
    mocks.requestMagicLink.mockResolvedValue({ ok: false, code: 'rate_limited' });

    const response = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://landing.example.com'),
    );

    expect(response.status).toBe(429);
  });

  it('maps a delivery failure to 500', async () => {
    mocks.requestMagicLink.mockResolvedValue({ ok: false, code: 'send_failed' });

    const response = await POST(
      makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://landing.example.com'),
    );

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe('Failed to send access link');
  });
});


describe('embed error response origins', () => {
  it.each(['https://landing.example.com', 'https://other.example.com'])('keeps validation errors readable only for the allowed origin: %s', async (origin) => {
    const response = await POST(makeRequest({ productSlug: 'free-guide', email: 'invalid' }, origin));
    expect(response.status).toBe(400);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin === 'https://landing.example.com' ? origin : null);
  });
  it('keeps malformed JSON readable using the product query', async () => {
    const response = await POST(new Request('http://localhost/api/embed/free-access?productSlug=free-guide', {
      method: 'POST', headers: { Origin: 'https://landing.example.com', 'Content-Type': 'application/json' }, body: '{',
    }));
    expect(response.status).toBe(400);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://landing.example.com');
  });
  it.each([404, 429])('includes CORS for a %s response', async (status) => {
    if (status === 404) mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, is_active: false } }));
    else mocks.checkRateLimit.mockImplementation(async action => action !== 'embed_free_access');
    const response = await POST(makeRequest({ productSlug: 'free-guide', email: 'buyer@example.com' }, 'https://landing.example.com'));
    expect(response.status).toBe(status);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://landing.example.com');
  });
});

it.each(['pl', 'en'])('passes free checkout language %s to its confirmation link', async locale => {
  const response = await POST(makeRequest({ productSlug: 'free-guide', email: 'lead@example.com', locale }, 'https://landing.example.com'));
  expect(response.status).toBe(200);
  expect(mocks.requestMagicLink).toHaveBeenCalledWith(expect.objectContaining({ locale }));
});

it('matches the standard free form without collecting profile modules', async () => {
  mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 3, max: 5, mode: 'hidden' }, { id: 'participants', required: true, prefill_from_buyer: false }] } } }));
  expect((await POST(makeRequest({ productSlug: product.slug, email: 'buyer@example.com' }, 'https://landing.example.com'))).status).toBe(200);
  expect(mocks.requestMagicLink).toHaveBeenCalled();
});

it('directs an event with required participants to its standard form', async () => {
  mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, event_mode: true, checkout_profile: { v: 1, modules: [{ id: 'quantity', min: 1, max: 3, mode: 'checkout' }, { id: 'participants', required: true, prefill_from_buyer: false }] } } }));
  const response = await POST(makeRequest({ productSlug: product.slug, email: 'buyer@example.com', locale: 'pl' }, 'https://landing.example.com'));
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ code: 'STANDARD_CHECKOUT_REQUIRED', productUrl: expect.stringContaining(`/pl/p/${product.slug}`) });
  expect(mocks.requestMagicLink).not.toHaveBeenCalled();
});

describe('POST /api/embed/free-access — only free products', () => {
  const request = () => makeRequest({ productSlug: 'free-guide', email: 'lead@example.com' }, 'https://landing.example.com');

  it.each([
    ['pay-what-you-want with a paid minimum', { allow_custom_price: true, custom_price_min: 1 }],
    ['event with price 0', { event_mode: true }],
  ])('sends a %s to the product page', async (_name, fields) => {
    mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, ...fields } }));
    const response = await POST(request());
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'STANDARD_CHECKOUT_REQUIRED', productUrl: expect.stringContaining('/p/free-guide') });
    expect(mocks.requestMagicLink).not.toHaveBeenCalled();
  });

  it('gives a pay-what-you-want product with minimum 0 by link', async () => {
    mocks.createAdminClient.mockReturnValue(makeDbMock({ product: { ...product, ...{ allow_custom_price: true, custom_price_min: 0 } } }));
    expect((await POST(request())).status).toBe(200);
    expect(mocks.requestMagicLink).toHaveBeenCalled();
  });
});
