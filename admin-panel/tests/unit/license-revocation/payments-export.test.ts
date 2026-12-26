/** The CSV export answers about the shop's license only to an administrator. */
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/admin/payments/export/route';

const caller = vi.hoisted(() => ({ user: null as { id: string } | null, tier: 'free' }));
vi.mock('@/lib/rate-limiting', async importActual => ({
  ...(await importActual<typeof import('@/lib/rate-limiting')>()),
  checkRateLimit: async () => false,
}));
vi.mock('@/lib/license/resolve', () => ({ resolveCurrentTier: async () => caller.tier }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: caller.user }, error: null }) } }) }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({}),
  createPlatformClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'row' }, error: null }) }) }) }) }),
}));

const post = () => POST(new NextRequest('http://localhost/api/admin/payments/export', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }));

beforeEach(() => { caller.user = null; });

describe('admin payments export', () => {
  it.each(['free', 'registered'])('answers 401 without a login on a %s shop', async tier => {
    caller.tier = tier;
    expect((await post()).status).toBe(401);
  });

  it('answers 403 to an administrator of a shop without a license', async () => {
    caller.user = { id: crypto.randomUUID() };
    caller.tier = 'free';
    const response = await post();
    expect([response.status, await response.json()]).toEqual([403, { code: 'license_required', error: expect.stringContaining('requires a Sellf license') }]);
  });

  it('identifies the hourly export limit', async () => {
    caller.user = { id: crypto.randomUUID() };
    caller.tier = 'registered';
    const response = await post();
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ code: 'rate_limited', error: 'Rate limit exceeded. Maximum 5 exports per hour.' });
  });
});
