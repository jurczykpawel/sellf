import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

const rateLimiting = vi.hoisted(() => ({ checkRateLimit: vi.fn() }));
vi.mock('@/lib/rate-limiting', () => rateLimiting);

const userClient = vi.hoisted(() => ({ auth: { getUser: vi.fn() }, rpc: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => userClient }));

const serviceClient = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => serviceClient }));

import { POST } from '@/app/api/coupons/auto-apply/route';

const PRODUCT_ID = 'a1b2c3d4-e5f6-7890-abcd-ef0123456789';

function request(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/coupons/auto-apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  rateLimiting.checkRateLimit.mockResolvedValue(true);
  userClient.rpc.mockResolvedValue({ data: { found: false }, error: null });
  serviceClient.rpc.mockResolvedValue({ data: { found: false }, error: null });
});

describe('POST /api/coupons/auto-apply', () => {
  it('returns no coupon to a guest for a typed address, so a coupon bound to an address stays with its owner @J793', async () => {
    userClient.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    serviceClient.rpc.mockResolvedValue({ data: { found: true, code: 'PERSONAL20', discount_type: 'percentage' }, error: null });
    userClient.rpc.mockResolvedValue({ data: { found: true, code: 'PERSONAL20', discount_type: 'percentage' }, error: null });

    const res = await POST(request({ email: 'someone-else@example.com', productId: PRODUCT_ID }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: false });
    expect(serviceClient.rpc).not.toHaveBeenCalled();
    expect(userClient.rpc).not.toHaveBeenCalled();
  });

  it('looks up a signed-in user with their own session', async () => {
    userClient.auth.getUser.mockResolvedValue({
      data: { user: { id: 'u1', email: 'buyer@example.com' } },
      error: null,
    });

    await POST(request({ email: 'someone@example.com', productId: PRODUCT_ID }));

    expect(userClient.rpc).toHaveBeenCalledWith('find_auto_apply_coupon', {
      customer_email_param: 'buyer@example.com',
      product_id_param: PRODUCT_ID,
    });
    expect(serviceClient.rpc).not.toHaveBeenCalled();
  });

  it.each(['percentage', 'fixed', 'set_price'])('keeps the verified scope of an automatically selected %s coupon without holding a slot', async (discount_type) => {
    userClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'buyer@example.com' } }, error: null });
    userClient.rpc.mockResolvedValue({ data: { found: true, code: 'fixed49', discount_type }, error: null });
    const productQuery = { select: () => productQuery, eq: () => productQuery, single: async () => ({ data: { currency: 'PLN' }, error: null }) };
    serviceClient.from.mockReturnValue(productQuery);
    serviceClient.rpc.mockResolvedValue({ data: { valid: true, code: 'FIXED49', discount_type, allowed_product_ids: [PRODUCT_ID], exclude_order_bumps: false }, error: null });

    const res = await POST(request({ email: 'buyer@example.com', productId: PRODUCT_ID }));

    expect(res.status).toBe(200);
    expect(serviceClient.rpc).toHaveBeenCalledWith('verify_coupon', expect.objectContaining({ product_id_param: PRODUCT_ID, customer_email_param: 'buyer@example.com', reserve_param: false }));
    expect(await res.json()).toMatchObject({ found: true, allowed_product_ids: [PRODUCT_ID], exclude_order_bumps: false });
  });

  it('returns 429 before any lookup when the client is over its limit', async () => {
    userClient.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    rateLimiting.checkRateLimit.mockResolvedValue(false);
    const res = await POST(request({ email: 'guest@example.com', productId: PRODUCT_ID }));
    expect(res.status).toBe(429);
    expect(serviceClient.rpc).not.toHaveBeenCalled();
    expect(userClient.rpc).not.toHaveBeenCalled();
  });

  it('counts a signed-in buyer against their own bucket, not the shared client address', async () => {
    userClient.auth.getUser.mockResolvedValue({
      data: { user: { id: 'u1', email: 'buyer@example.com' } },
      error: null,
    });

    await POST(request({ email: 'buyer@example.com', productId: PRODUCT_ID }));

    expect(rateLimiting.checkRateLimit).toHaveBeenCalledWith('coupon_auto_apply', 60, 60, 'u1');
  });

  it('keeps guests on the per-client bucket', async () => {
    userClient.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });

    await POST(request({ email: 'guest@example.com', productId: PRODUCT_ID }));

    expect(rateLimiting.checkRateLimit).toHaveBeenCalledWith('coupon_auto_apply', 10, 60, undefined);
  });

  it('tells the client when to retry', async () => {
    userClient.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    rateLimiting.checkRateLimit.mockResolvedValue(false);
    const res = await POST(request({ email: 'guest@example.com', productId: PRODUCT_ID }));
    expect(res.headers.get('Retry-After')).toBe('3600');
    expect(await res.json()).toMatchObject({ error: 'rate_limited', retryAfterSeconds: 3600 });
  });
});
