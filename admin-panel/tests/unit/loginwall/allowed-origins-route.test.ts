import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth-server', () => ({
  requireAdminApiWithRequest: vi.fn(),
}));

const adminClient = {
  from: vi.fn(),
};

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => adminClient,
}));

vi.mock('@/lib/embed/checkout-embed', async () => {
  const actual = await vi.importActual<typeof import('@/lib/embed/checkout-embed')>(
    '@/lib/embed/checkout-embed',
  );
  return {
    ...actual,
    loadAllowedOriginsForProduct: vi.fn(),
  };
});

import { requireAdminApiWithRequest } from '@/lib/auth-server';
import { loadAllowedOriginsForProduct } from '@/lib/embed/checkout-embed';
import { GET } from '@/app/api/admin/embed/allowed-origins/route';

const PRODUCT_ID = 'a1b2c3d4-e5f6-7890-abcd-ef0123456789';
const SELLER_ID = '33333333-3333-3333-3333-333333333333';

function makeRequest(query: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/admin/embed/allowed-origins${query}`);
}

function mockProductLookup(seller_id: string | null | undefined) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: () =>
      Promise.resolve({ data: seller_id === undefined ? null : { seller_id }, error: null }),
  };
  adminClient.from.mockImplementation((table: string) => table === 'products' ? chain : { ...chain, maybeSingle: async () => ({ data: null, error: null }) });
}

beforeEach(() => {
  vi.mocked(requireAdminApiWithRequest).mockReset();
  vi.mocked(loadAllowedOriginsForProduct).mockReset();
  adminClient.from.mockReset();
});

describe('GET /api/admin/embed/allowed-origins', () => {
  it('401s when the caller is not authenticated', async () => {
    vi.mocked(requireAdminApiWithRequest).mockRejectedValue(new Error('Unauthorized'));
    const res = await GET(makeRequest(`?productId=${PRODUCT_ID}`));
    expect(res.status).toBe(401);
  });

  it('403s when the caller is not an admin', async () => {
    vi.mocked(requireAdminApiWithRequest).mockRejectedValue(new Error('Forbidden'));
    const res = await GET(makeRequest(`?productId=${PRODUCT_ID}`));
    expect(res.status).toBe(403);
  });

  it('400s when productId is missing', async () => {
    vi.mocked(requireAdminApiWithRequest).mockResolvedValue({} as never);
    const res = await GET(makeRequest(''));
    expect(res.status).toBe(400);
  });

  it('400s when productId is not a UUID', async () => {
    vi.mocked(requireAdminApiWithRequest).mockResolvedValue({} as never);
    const res = await GET(makeRequest('?productId=nope'));
    expect(res.status).toBe(400);
  });

  it('404s when the product does not exist', async () => {
    vi.mocked(requireAdminApiWithRequest).mockResolvedValue({} as never);
    mockProductLookup(undefined);
    const res = await GET(makeRequest(`?productId=${PRODUCT_ID}`));
    expect(res.status).toBe(404);
  });

  it('returns the configured origins for the product seller', async () => {
    vi.mocked(requireAdminApiWithRequest).mockResolvedValue({} as never);
    mockProductLookup(SELLER_ID);
    vi.mocked(loadAllowedOriginsForProduct).mockResolvedValue(['https://customer.example']);
    const res = await GET(makeRequest(`?productId=${PRODUCT_ID}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ origins: ['https://customer.example'] });
  });

  it('returns an empty array when no origins are configured', async () => {
    vi.mocked(requireAdminApiWithRequest).mockResolvedValue({} as never);
    mockProductLookup(SELLER_ID);
    vi.mocked(loadAllowedOriginsForProduct).mockResolvedValue([]);
    const res = await GET(makeRequest(`?productId=${PRODUCT_ID}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ origins: [] });
  });
});

it('returns the latest embed usage only after checking administrator authorization', async () => {
  vi.mocked(requireAdminApiWithRequest).mockResolvedValue({} as never);
  mockProductLookup(SELLER_ID);
  const original = adminClient.from.getMockImplementation()!;
  const usage = { origin: 'https://customer.example', created_at: '2026-11-23T10:00:00Z' };
  const chain = { select: () => chain, eq: vi.fn(() => chain), in: () => chain, order: () => chain, limit: () => chain, maybeSingle: async () => ({ data: usage, error: null }) };
  adminClient.from.mockImplementation((table: string) => table === 'embed_checkout_log' ? chain : original(table));
  const res = await GET(makeRequest(`?productId=${PRODUCT_ID}&usage=1`));
  expect(await res.json()).toMatchObject({ lastUsage: usage });
  expect(chain.eq).toHaveBeenCalledWith('product_id', PRODUCT_ID);
});

/** The log table as rows the route's query filters, orders and limits. */
function mockEmbedLog(rows: { product_id: string; status: string; origin: string; created_at: string }[]) {
  const products = { select: () => products, eq: () => products, maybeSingle: async () => ({ data: { seller_id: SELLER_ID }, error: null }) };
  adminClient.from.mockImplementation((table: string) => {
    if (table === 'products') return products;
    let result = [...rows];
    const log = {
      select: () => log,
      eq: (column: keyof typeof rows[number], value: string) => { result = result.filter(r => r[column] === value); return log; },
      in: (column: keyof typeof rows[number], values: string[]) => { result = result.filter(r => values.includes(r[column])); return log; },
      order: () => { result.sort((a, b) => b.created_at.localeCompare(a.created_at)); return log; },
      limit: (n: number) => { result = result.slice(0, n); return log; },
      maybeSingle: async () => ({ data: result[0] ? { origin: result[0].origin, created_at: result[0].created_at } : null, error: null }),
    };
    return log;
  });
}

describe('embed usage shown in the product editor', () => {
  it('counts a sale or a sent access link, not a refused or filtered attempt', async () => {
    vi.mocked(requireAdminApiWithRequest).mockResolvedValue({} as never);
    vi.mocked(loadAllowedOriginsForProduct).mockResolvedValue(['https://shop.test']);
    mockEmbedLog([
      { product_id: PRODUCT_ID, status: 'session_created', origin: 'https://shop.test', created_at: '2026-12-01T10:00:00Z' },
      { product_id: PRODUCT_ID, status: 'denied', origin: 'https://probe.test', created_at: '2026-12-02T10:00:00Z' },
      { product_id: PRODUCT_ID, status: 'rate_limited', origin: 'https://probe.test', created_at: '2026-12-03T10:00:00Z' },
      { product_id: PRODUCT_ID, status: 'bot_filtered', origin: 'https://probe.test', created_at: '2026-12-04T10:00:00Z' },
    ]);
    const body = await (await GET(makeRequest(`?productId=${PRODUCT_ID}&usage=1`))).json();
    expect(body.lastUsage).toEqual({ origin: 'https://shop.test', created_at: '2026-12-01T10:00:00Z' });
  });

  it('reports no usage when only refused attempts were logged', async () => {
    vi.mocked(requireAdminApiWithRequest).mockResolvedValue({} as never);
    vi.mocked(loadAllowedOriginsForProduct).mockResolvedValue([]);
    mockEmbedLog([{ product_id: PRODUCT_ID, status: 'denied', origin: 'https://probe.test', created_at: '2026-12-02T10:00:00Z' }]);
    const body = await (await GET(makeRequest(`?productId=${PRODUCT_ID}&usage=1`))).json();
    expect(body.lastUsage).toBeNull();
  });
});
