/** A write authorised by the session cookie is taken only from the shop's own pages. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { signParticipantsToken } from '@/lib/orders/participants-token';

const ORIGIN = 'https://shop.example.com:8443';
const orderId = '7b0f9c3e-2f0a-4f55-9b1e-0d7f0e5a1a11';
const saved = vi.hoisted(() => ({ submit: vi.fn(), grant: vi.fn() }));
const owner = { id: 'owner' };
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: owner }, error: null }) },
  from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'p', slug: 'free', is_active: true }, error: null }) }) }) }),
}) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { user_id: owner.id, order_details: null }, error: null }) }) }) }),
}) }));
vi.mock('@/lib/orders/participants-service', () => ({ submitParticipants: saved.submit, orderSeats: async () => 1 }));
vi.mock('@/lib/services/free-product-access', () => ({ grantFreeProductAccess: saved.grant }));
vi.mock('@/lib/tracking', () => ({ trackServerSideConversion: async () => undefined }));
vi.mock('@/lib/attribution/store', () => ({ attributionRequestContext: async () => ({}), recordFreeAttribution: async () => undefined }));

beforeEach(() => {
  vi.stubEnv('SITE_URL', ORIGIN);
  vi.stubEnv('CHECKOUT_BINDING_SECRET', 'x'.repeat(64));
  saved.submit.mockReset().mockResolvedValue({ ok: true });
  saved.grant.mockReset().mockResolvedValue({ accessGranted: true, alreadyHadAccess: true, otoInfo: null });
});

const post = (path: string, headers: Record<string, string>, body: unknown) =>
  new NextRequest(`${ORIGIN}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
const json = { 'content-type': 'application/json' };
const sister = { origin: 'https://blog.example.com', 'sec-fetch-site': 'same-site', 'content-type': 'text/plain; application/json' };
const own = { ...json, origin: ORIGIN, 'sec-fetch-site': 'same-origin' };

async function participants(headers: Record<string, string>, extra: Record<string, unknown> = {}) {
  const { POST } = await import('@/app/api/orders/participants/route');
  return (await POST(post('/api/orders/participants', headers, { orderId, people: [], ...extra }))).status;
}
async function grant(headers: Record<string, string>) {
  const { POST } = await import('@/app/api/public/products/[slug]/grant-access/route');
  return (await POST(post('/api/public/products/free/grant-access', headers, {}), { params: Promise.resolve({ slug: 'free' }) })).status;
}

describe('participant list', () => {
  it('refuses a sister subdomain that relies on the cookie', async () => {
    expect(await participants(sister)).toBe(403);
    expect(saved.submit).not.toHaveBeenCalled();
  });
  it('saves from the shop page, also with a port and inside a frame of the shop', async () => {
    expect(await participants(own)).toBe(200);
    expect(await participants({ ...own, 'sec-fetch-dest': 'empty' })).toBe(200);
  });
  it('saves with the signed link from any device or origin', async () => {
    expect(await participants(json, { token: signParticipantsToken(orderId) })).toBe(200);
  });
});

describe('free product claim', () => {
  it('refuses a sister subdomain', async () => {
    expect(await grant(sister)).toBe(403);
    expect(saved.grant).not.toHaveBeenCalled();
  });
  it('accepts the shop form and a bodiless call', async () => {
    expect(await grant(own)).toBe(200);
    const { POST } = await import('@/app/api/public/products/[slug]/grant-access/route');
    const bodiless = new NextRequest(`${ORIGIN}/api/public/products/free/grant-access`, { method: 'POST', headers: { origin: ORIGIN, 'content-length': '0' } });
    expect((await POST(bodiless, { params: Promise.resolve({ slug: 'free' }) })).status).toBe(200);
  });
  it('accepts the form opened on the www address of the shop, which posts to itself', async () => {
    expect(await grant({ ...json, origin: 'https://www.shop.example.com:8443', 'sec-fetch-site': 'same-origin' })).toBe(200);
    expect(await grant({ ...json, origin: 'https://www.shop.example.com:8443', 'sec-fetch-site': 'same-site' })).toBe(403);
  });
});
