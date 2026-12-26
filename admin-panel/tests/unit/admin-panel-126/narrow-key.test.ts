/** A narrow API key reads what its own permissions cover. */
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const key = vi.hoisted(() => ({ scopes: [] as string[] }));
const impact = { orders: 3, licenses: 2, hasHistory: true, bundleReferences: [] };
const id = 'aaaaaaaa-0000-4000-a000-000000000001';
const q = vi.hoisted(() => () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ error: null, data: { id: 'x', name: 'Hidden', slug: 'hidden', is_active: false, is_listed: false } }) }; return q; });
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(),
  authenticate: async () => ({ method: 'api_key', scopes: key.scopes, supabase: { from: q, rpc: async () => ({ data: impact, error: null }) } }) }));
vi.mock('@/lib/api/middleware', async original => ({ ...await original<typeof import('@/lib/api/middleware')>(),
  authenticateApiKeyPrincipal: async () => ({ method: 'api_key', scopes: key.scopes, admin: { userId: 'aaaaaaaa-0000-4000-a000-00000000000a' }, apiKey: { id: 'aaaaaaaa-0000-4000-a000-00000000000b' } }) }));
vi.mock('@/lib/supabase/admin', () => ({ createPlatformClient: () => ({ from: q }), createAdminClient: () => ({ from: q }) }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true }));
vi.mock('@/lib/storefront-templates/offer-repository', async original => ({ ...await original<object>(), readOfferConfig: async () => ({ success: true, data: null }) }));
import { GET as deletionImpact } from '@/app/api/v1/products/[id]/deletion-impact/route';
import { GET as offer } from '@/app/api/v1/products/[id]/offer/config/route';

const get = async (handler: typeof offer) => (await handler(new NextRequest('http://localhost/x', { headers: { authorization: 'Bearer k' } }), { params: Promise.resolve({ id }) })).json();
beforeEach(() => { key.scopes = []; });

it('tells a products:read key only whether the product has history', async () => {
  key.scopes = ['products:read'];
  expect((await get(deletionImpact)).data).toEqual({ hasHistory: true });
});
it('gives the counts to a products:write key', async () => {
  key.scopes = ['products:write'];
  expect((await get(deletionImpact)).data).toEqual(impact);
});
it('leaves name and slug out for a key without products:read', async () => {
  key.scopes = ['templates:read'];
  const body = await get(offer);
  expect(body.productId).toBe(id);
  expect(body).not.toHaveProperty('productName');
  expect(body).not.toHaveProperty('productSlug');
});
it.each(['products:read', 'products:write'])('returns name and slug with %s', async scope => {
  key.scopes = ['templates:read', scope];
  expect(await get(offer)).toMatchObject({ productName: 'Hidden', productSlug: 'hidden' });
});
