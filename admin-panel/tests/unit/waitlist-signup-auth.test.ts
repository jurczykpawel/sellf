/**
 * `/api/waitlist/signup` skips captcha + body email validation when the
 * caller is authenticated AND no body email is provided — falls back to
 * session email. Authenticated callers can opt into a different
 * notification address by passing body.email, in which case the request
 * is treated as untrusted input (format check + captcha verification),
 * exactly like the anonymous path. Anonymous callers retain the email
 * + captcha contract.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));
vi.mock('@/lib/services/webhook-service', () => ({
  WebhookService: { trigger: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('@/lib/security/identity-rate-limit', () => ({ checkIdentityRateLimit: async () => true }));
vi.mock('@/lib/rate-limiting', () => ({
  getRateLimitIdentifier: async () => 'ip:203.0.113.7',
  checkRateLimit: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/lib/captcha/verify', () => ({
  verifyCaptchaToken: vi.fn(),
}));
vi.mock('@/lib/captcha/config', () => ({
  getCaptchaProvider: vi.fn().mockReturnValue('none'),
}));

import { WebhookService } from '@/lib/services/webhook-service';
import { POST } from '@/app/api/waitlist/signup/route';
import { createClient } from '@/lib/supabase/server';
import { verifyCaptchaToken } from '@/lib/captcha/verify';

const VALID_PRODUCT_ID = '11111111-2222-3333-4444-555555555555';

function buildSupabase(opts: {
  userEmail: string | null;
  product?: { enable_waitlist: boolean } | null;
}) {
  return {
    auth: {
      getUser: async () => ({
        data: { user: opts.userEmail ? { id: 'user-1', email: opts.userEmail } : null },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: opts.product
              ? {
                  id: VALID_PRODUCT_ID,
                  name: 'Test Product',
                  slug: 'test-product',
                  price: 0,
                  currency: 'PLN',
                  icon: null,
                  enable_waitlist: opts.product.enable_waitlist,
                }
              : null,
            error: opts.product ? null : { message: 'not found' },
          }),
        }),
      }),
    }),
  };
}

function buildRequest(body: unknown): Request {
  return new Request('http://localhost/api/waitlist/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NODE_ENV = 'production';
  process.env.ALTCHA_HMAC_KEY = 'test-hmac-key';
  delete process.env.NEXT_PUBLIC_TURNSTILE_TEST_MODE;
});

describe('POST /api/waitlist/signup — authenticated user', () => {
  it('uses session email and skips captcha verification', async () => {
    (createClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildSupabase({
        userEmail: 'authed@example.com',
        product: { enable_waitlist: true },
      }) as never,
    );

    const res = await POST(
      buildRequest({ productId: VALID_PRODUCT_ID }),
    );
    expect(res.status).toBe(200);
    expect(verifyCaptchaToken).not.toHaveBeenCalled();
  });

  it('treats body email as an opt-in override and verifies captcha for it', async () => {
    (createClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildSupabase({
        userEmail: 'authed@example.com',
        product: { enable_waitlist: true },
      }) as never,
    );
    (verifyCaptchaToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
    });

    const res = await POST(
      buildRequest({
        email: 'override@example.com',
        productId: VALID_PRODUCT_ID,
        captchaToken: 'valid',
      }),
    );
    expect(res.status).toBe(200);
    expect(verifyCaptchaToken).toHaveBeenCalledTimes(1);
  });

  it('rejects opt-in override when captcha verification fails', async () => {
    (createClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildSupabase({
        userEmail: 'authed@example.com',
        product: { enable_waitlist: true },
      }) as never,
    );
    (verifyCaptchaToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      error: 'Security verification failed',
    });

    const res = await POST(
      buildRequest({
        email: 'override@example.com',
        productId: VALID_PRODUCT_ID,
        captchaToken: 'bad',
      }),
    );
    expect(res.status).toBe(400);
    expect(verifyCaptchaToken).toHaveBeenCalledTimes(1);
  });

  it('rejects override with malformed email before consulting captcha', async () => {
    (createClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildSupabase({
        userEmail: 'authed@example.com',
        product: { enable_waitlist: true },
      }) as never,
    );

    const res = await POST(
      buildRequest({
        email: 'not-an-email',
        productId: VALID_PRODUCT_ID,
        captchaToken: 'valid',
      }),
    );
    expect(res.status).toBe(400);
    expect(verifyCaptchaToken).not.toHaveBeenCalled();
  });
});

describe('POST /api/waitlist/signup — always verifies captcha, regardless of provider', () => {
  it('still calls verifyCaptchaToken (and can be rejected by it) when the provider reports none', async () => {
    (createClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildSupabase({
        userEmail: null,
        product: { enable_waitlist: true },
      }) as never,
    );
    // verifyCaptchaToken is mocked in this suite; here it stands in for the
    // real fail-closed behavior it has when no provider is configured in
    // production (covered directly in captcha/verify.test.ts).
    (verifyCaptchaToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      error: 'Security verification unavailable',
    });

    const res = await POST(
      buildRequest({
        email: 'anon@example.com',
        productId: VALID_PRODUCT_ID,
        captchaToken: null,
      }),
    );

    expect(verifyCaptchaToken).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(400);
  });
});

describe('POST /api/waitlist/signup — anonymous user', () => {
  it('rejects when captcha verification fails', async () => {
    (createClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildSupabase({
        userEmail: null,
        product: { enable_waitlist: true },
      }) as never,
    );
    (verifyCaptchaToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      error: 'Security verification failed',
    });

    const res = await POST(
      buildRequest({
        email: 'anon@example.com',
        productId: VALID_PRODUCT_ID,
        captchaToken: 'bad',
      }),
    );
    expect(res.status).toBe(400);
    expect(verifyCaptchaToken).toHaveBeenCalledTimes(1);
  });

  it('accepts when captcha verifies', async () => {
    (createClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildSupabase({
        userEmail: null,
        product: { enable_waitlist: true },
      }) as never,
    );
    (verifyCaptchaToken as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
    });

    const res = await POST(
      buildRequest({
        email: 'anon@example.com',
        productId: VALID_PRODUCT_ID,
        captchaToken: 'valid',
      }),
    );
    expect(res.status).toBe(200);
  });

  it('rejects when body has no email', async () => {
    (createClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildSupabase({
        userEmail: null,
        product: { enable_waitlist: true },
      }) as never,
    );

    const res = await POST(
      buildRequest({ productId: VALID_PRODUCT_ID }),
    );
    expect(res.status).toBe(400);
    expect(verifyCaptchaToken).not.toHaveBeenCalled();
  });

  it('rejects malformed product id without consulting session', async () => {
    (createClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildSupabase({ userEmail: null }) as never,
    );

    const res = await POST(
      buildRequest({ email: 'a@b.co', productId: 'not-a-uuid' }),
    );
    expect(res.status).toBe(400);
  });
});

it.each(['pl', 'en'])('passes the waitlist page language %s to delivery', async locale => {
  vi.mocked(createClient).mockResolvedValue(buildSupabase({ userEmail: 'authed@example.com', product: { enable_waitlist: true } }) as never);
  expect((await POST(buildRequest({ productId: VALID_PRODUCT_ID, locale }))).status).toBe(200);
  expect(WebhookService.trigger).toHaveBeenCalledWith('waitlist.signup', expect.objectContaining({ customer: { email: 'authed@example.com', locale, emailConfirmed: true } }), undefined, VALID_PRODUCT_ID);
});
