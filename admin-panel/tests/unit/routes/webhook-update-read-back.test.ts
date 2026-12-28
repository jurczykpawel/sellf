/** A webhook update answers 200 only with the full stored record. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), single: vi.fn() }));
vi.mock('@/lib/api', async (actual) => ({
  ...(await actual<typeof import('@/lib/api')>()), authenticate: mocks.authenticate,
}));
vi.mock('@/lib/webhooks/endpoint-products', () => ({
  getEndpointProductIds: vi.fn(async () => []), setEndpointScoping: vi.fn(), validateEndpointProducts: vi.fn(),
}));
import { PATCH } from '@/app/api/v1/webhooks/[id]/route';

const id = 'ca4d8bda-014e-46b7-a3eb-13cbf1e250af';
const webhook = { id, url: 'https://hooks.example.com/sellf', secret: `whsec_${'9'.repeat(32)}`, events: ['purchase.completed'] };

function patch(body: object) {
  return PATCH(new NextRequest(`http://localhost/api/v1/webhooks/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
}

describe.each([['a change', { is_active: false }], ['no change', {}]])('webhook update with %s', (_name, body) => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(), single: mocks.single,
      then: (resolve: (value: unknown) => unknown) => resolve({ error: null }),
    };
    mocks.authenticate.mockResolvedValue({ supabase: { from: () => query } });
    mocks.single.mockResolvedValueOnce({ data: webhook, error: null });
  });

  it('returns the stored record', async () => {
    mocks.single.mockResolvedValueOnce({ data: webhook, error: null });
    const response = await patch(body);
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ id, url: webhook.url, product_ids: [] });
  });

  it.each([['57014', 500], ['PGRST116', 404]])('reports a failed read-back (%s) as %i', async (code, status) => {
    mocks.single.mockResolvedValueOnce({ data: null, error: { code, message: 'read failed' } });
    expect((await patch(body)).status).toBe(status);
  });
});
