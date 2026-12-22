/**
 * A signed-in shop user who is not an admin is identified but not allowed:
 * /api/v1 answers 403 FORBIDDEN, while an anonymous caller still gets 401.
 *
 * @see src/lib/api/middleware.ts (authenticate)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const getUserMock = vi.fn();
const adminSingleMock = vi.fn();
const verifyApiKeyMock = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: getUserMock },
    from: () => ({ select: () => ({ eq: () => ({ single: adminSingleMock }) }) }),
  })),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({})),
  createPlatformClient: vi.fn(() => ({ rpc: verifyApiKeyMock, from: vi.fn() })),
}));

vi.mock('@/lib/rate-limiting', () => ({
  checkRateLimit: vi.fn().mockResolvedValue(true),
  checkRateLimitForIdentifier: vi.fn().mockResolvedValue(true),
  getRateLimitIdentifier: vi.fn(),
}));

import { authenticate, handleApiError, _resetApiKeyAuthCacheForTests } from '@/lib/api/middleware';

const UNKNOWN_KEY = 'sf_live_' + 'a'.repeat(64);

function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/v1/products', { method: 'GET', headers });
}

async function statusOf(req: NextRequest): Promise<{ status: number; code: string }> {
  try {
    await authenticate(req);
    return { status: 200, code: 'OK' };
  } catch (error) {
    const response = handleApiError(error, req);
    const body = await response.json();
    return { status: response.status, code: body.error.code };
  }
}

describe('authenticate() — who is calling /api/v1', () => {
  beforeEach(() => {
    getUserMock.mockReset();
    adminSingleMock.mockReset();
    verifyApiKeyMock.mockReset();
    _resetApiKeyAuthCacheForTests();
  });

  it('answers 403 FORBIDDEN to a signed-in user who is not an admin', async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: 'buyer-1', email: 'buyer@example.com' } }, error: null });
    adminSingleMock.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });

    expect(await statusOf(request())).toEqual({ status: 403, code: 'FORBIDDEN' });
  });

  it('answers 401 UNAUTHORIZED when nobody is signed in and no key is sent', async () => {
    getUserMock.mockResolvedValue({ data: { user: null }, error: null });

    expect(await statusOf(request())).toEqual({ status: 401, code: 'UNAUTHORIZED' });
  });

  it('keeps 401 for an unknown API key even when a non-admin session cookie is present', async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: 'buyer-1', email: 'buyer@example.com' } }, error: null });
    adminSingleMock.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
    verifyApiKeyMock.mockResolvedValue({ data: [], error: null });

    expect(await statusOf(request({ authorization: `Bearer ${UNKNOWN_KEY}` }))).toEqual({ status: 401, code: 'UNAUTHORIZED' });
  });
});
