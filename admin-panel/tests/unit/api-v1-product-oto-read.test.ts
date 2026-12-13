/**
 * GET /api/v1/products/:id/oto answers "no offer" only when there is none. A failed read is an
 * error: the product editor would otherwise save "no offer" and remove the stored one.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mock = vi.hoisted(() => ({ authenticate: vi.fn() }));
vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), authenticate: mock.authenticate }));
import { GET } from '@/app/api/v1/products/[id]/oto/route';

const PRODUCT_ID = 'e5000000-0000-4000-a000-000000000021';
let productRead: { data: unknown; error: unknown };
let otoRead: { data: unknown; error: unknown };

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  productRead = { data: { id: PRODUCT_ID }, error: null };
  otoRead = { data: null, error: null };
  const from = (table: string) => {
    const query = {
      select: () => query, eq: () => query,
      single: async () => productRead,
      maybeSingle: async () => (table === 'oto_offers' ? otoRead : productRead),
    };
    return query;
  };
  mock.authenticate.mockResolvedValue({ scopes: ['products:read'], supabase: { from } });
});

const read = () => GET(new NextRequest(`http://localhost/api/v1/products/${PRODUCT_ID}/oto`), { params: Promise.resolve({ id: PRODUCT_ID }) });

it('answers has_oto=false when the product has no offer', async () => {
  const response = await read();
  expect(response.status).toBe(200);
  expect((await response.json()).data).toEqual({ has_oto: false });
});

it('fails instead of answering "no offer" when the offer cannot be read', async () => {
  otoRead = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
  const response = await read();
  expect(response.status).toBe(500);
  expect((await response.json()).data).toBeUndefined();
});

it('fails instead of answering "not found" when the product cannot be read', async () => {
  productRead = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
  const response = await read();
  expect(response.status).toBe(500);
});

it('answers not found for a missing product', async () => {
  productRead = { data: null, error: { code: 'PGRST116', message: 'no rows' } };
  const response = await read();
  expect(response.status).toBe(404);
});
