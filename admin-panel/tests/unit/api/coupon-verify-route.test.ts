import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

const rateLimiting = vi.hoisted(() => ({
  checkRateLimit: vi.fn(),
  checkRateLimitForIdentifier: vi.fn(),
  getRateLimitIdentifier: vi.fn(),
  hasRateLimitSlot: vi.fn(),
}));
vi.mock('@/lib/rate-limiting', () => rateLimiting);

const userClient = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), auth: { getUser: async () => ({ data: { user: null } }) } }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => userClient }));

const serviceClient = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => serviceClient }));

import { POST } from '@/app/api/coupons/verify/route';

const PRODUCT_ID = 'a1b2c3d4-e5f6-7890-abcd-ef0123456789';

function request(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/coupons/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  rateLimiting.checkRateLimit.mockResolvedValue(true);
  rateLimiting.hasRateLimitSlot.mockResolvedValue(true);
  rateLimiting.checkRateLimitForIdentifier.mockResolvedValue(true);
  rateLimiting.getRateLimitIdentifier.mockResolvedValue('ip:203.0.113.7');
  const productQuery = {
    select: () => productQuery,
    eq: () => productQuery,
    single: async () => ({ data: { currency: 'PLN' }, error: null }),
  };
  userClient.from.mockReturnValue(productQuery);
  serviceClient.rpc.mockResolvedValue({ data: { valid: false, error: 'Invalid code' }, error: null });
});

describe('POST /api/coupons/verify', () => {
  it.each(['B2B30 ', ' b2b30', '\tb2b30\n', '\u00a0b2b30\r\n'])(
    'normalizes surrounding whitespace before limits and lookup: %j', async code => {
      await POST(request({ code, productId: PRODUCT_ID }));
      expect(rateLimiting.checkRateLimitForIdentifier).toHaveBeenCalledWith(
        'coupon_verify_code', 5, 60, 'code:B2B30:ip:203.0.113.7',
      );
      expect(serviceClient.rpc).toHaveBeenCalledWith('verify_coupon', expect.objectContaining({ code_param: 'B2B30' }));
    },
  );

  it('preserves whitespace inside a code', async () => {
    await POST(request({ code: ' B2 B30 ', productId: PRODUCT_ID }));
    expect(serviceClient.rpc).toHaveBeenCalledWith('verify_coupon', expect.objectContaining({ code_param: 'B2 B30' }));
  });

  it('counts attempts on a code per client, not across all clients', async () => {
    await POST(request({ code: 'spring', productId: PRODUCT_ID }));

    expect(rateLimiting.checkRateLimitForIdentifier).toHaveBeenCalledWith(
      'coupon_verify_code',
      5,
      60,
      'code:SPRING:ip:203.0.113.7',
    );
  });

  it('verifies the coupon with the server client after its own limits passed', async () => {
    await POST(request({ code: 'spring', productId: PRODUCT_ID, email: 'buyer@example.com' }));

    expect(serviceClient.rpc).toHaveBeenCalledWith('verify_coupon', {
      code_param: 'SPRING',
      product_id_param: PRODUCT_ID,
      customer_email_param: 'buyer@example.com',
      currency_param: 'PLN',
      reserve_param: false,
    });
    expect(userClient.rpc).not.toHaveBeenCalled();
  });

  it('returns 429 without calling the database function when the client is over its limit', async () => {
    rateLimiting.checkRateLimit.mockResolvedValue(false);
    const res = await POST(request({ code: 'spring', productId: PRODUCT_ID }));
    expect(res.status).toBe(429);
    expect(serviceClient.rpc).not.toHaveBeenCalled();
  });

  // W148-11/W148-9: refreshing a checkout link re-verifies the same valid code; that must not
  // lock the buyer out (a 429 made the second tab load at full price). Only rejected answers
  // count toward the per-code budget; the per-client budget still caps every attempt.
  it('spends no attempt on a valid code @J311', async () => {
    rateLimiting.checkRateLimitForIdentifier.mockResolvedValue(false);
    serviceClient.rpc.mockResolvedValue({ data: { valid: true, id: 'c1', code: 'SPRING' }, error: null });
    const res = await POST(request({ code: 'spring', productId: PRODUCT_ID }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ valid: true, code: 'SPRING' });
    expect(rateLimiting.checkRateLimitForIdentifier).not.toHaveBeenCalled();
  });

  it('counts a rejected answer per code and client and returns 429 once that budget is spent @J311', async () => {
    rateLimiting.checkRateLimitForIdentifier.mockResolvedValue(false);
    const res = await POST(request({ code: 'spring', productId: PRODUCT_ID }));
    expect(res.status).toBe(429);
    expect(rateLimiting.checkRateLimitForIdentifier).toHaveBeenCalledWith(
      'coupon_verify_code', 5, 60, 'code:SPRING:ip:203.0.113.7',
    );
  });
});
