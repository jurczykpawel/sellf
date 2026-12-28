/** A login wall gate token is accepted for the page it was issued for. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const saved = vi.hoisted(() => ({ user: { id: '22222222-2222-2222-2222-222222222222' } }));
const SITE_A = 'https://a.example';
const SITE_B = 'https://b.example';
const SECRET = 'a'.repeat(64);

function chain(data: unknown) {
  const c = {
    select: () => c,
    eq: () => c,
    in: () => Promise.resolve({ data: [data], error: null }),
    maybeSingle: () => Promise.resolve({ data, error: null }),
  };
  return c;
}
const product = { id: 'p1', slug: 'kit', seller_id: 's1', is_active: true, archived_at: null };
const rows = (table: string) => chain(table === 'products' ? product : { product_id: 'p1', access_expires_at: null });

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: rows }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: saved.user }, error: null }) }, from: rows,
}) }));
vi.mock('@/lib/embed/checkout-embed', async (original) => ({
  ...(await original<typeof import('@/lib/embed/checkout-embed')>()),
  loadAllowedOriginsForProduct: async () => [SITE_A, SITE_B],
}));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true }));

import { GET } from '@/app/[locale]/loginwall/gate/route';
import { POST } from '@/app/api/loginwall/verify/route';
import { signGateToken } from '@/lib/loginwall/token';

beforeEach(() => {
  vi.stubEnv('SITE_URL', 'https://shop.example');
  vi.stubEnv('LOGINWALL_SECRET', SECRET);
});

async function tokenFor(page: string): Promise<string> {
  const res = await GET(new NextRequest(`https://shop.example/loginwall/gate?products=kit&redirect=${encodeURIComponent(page)}`));
  return res.headers.get('location')!.split('_sf_token=')[1];
}

async function verify(token: string, opts: { originHeader?: string; body?: Record<string, unknown> } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  if (opts.originHeader) headers.origin = opts.originHeader;
  const res = await POST(new NextRequest('https://shop.example/api/loginwall/verify', {
    method: 'POST', headers, body: JSON.stringify({ product: 'kit', ...opts.body }),
  }));
  return (await res.json()).access as boolean;
}

describe('gate token', () => {
  it('works from the browser on the page it was issued for', async () => {
    expect(await verify(await tokenFor(`${SITE_A}/page`), { originHeader: SITE_A })).toBe(true);
  });
  it('is refused from the browser on another page of the shop list', async () => {
    expect(await verify(await tokenFor(`${SITE_A}/page`), { originHeader: SITE_B })).toBe(false);
  });
  it('is refused when the seller server names another page', async () => {
    const token = await tokenFor(`${SITE_A}/page`);
    expect(await verify(token, { body: { origin: SITE_B } })).toBe(false);
    expect(await verify(token, { body: { origin: 'not an address' } })).toBe(false);
    expect(await verify(token, { body: { origin: 7 } })).toBe(false);
  });
  it('is accepted when the seller server names its page, also as a full address', async () => {
    const token = await tokenFor(`${SITE_A}/page`);
    expect(await verify(token, { body: { origin: SITE_A } })).toBe(true);
    expect(await verify(token, { body: { origin: `${SITE_A}/some/page` } })).toBe(true);
  });
  it('works for a server that names no page', async () => {
    expect(await verify(await tokenFor(`${SITE_A}/page`))).toBe(true);
  });
  it('issued before the update stays valid until it expires', async () => {
    const { token } = signGateToken({ userId: saved.user.id, authenticated: true, requested: ['kit'], owned: ['kit'], secret: SECRET });
    expect(await verify(token, { originHeader: SITE_B, body: { origin: SITE_B } })).toBe(true);
  });
});
