/** A webhook address is stored without surrounding spaces, on create and on update. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), from: vi.fn(), validate: vi.fn() }));
vi.mock('@/lib/api', async (actual) => ({
  ...(await actual<typeof import('@/lib/api')>()), authenticate: mocks.authenticate,
}));
vi.mock('@/lib/validations/webhook', async (actual) => ({
  ...(await actual<typeof import('@/lib/validations/webhook')>()), validateWebhookUrlForSave: mocks.validate,
}));
vi.mock('@/lib/license/resolve', async (actual) => ({
  ...(await actual<typeof import('@/lib/license/resolve')>()), checkFeature: vi.fn(async () => true),
}));
vi.mock('@/lib/webhooks/endpoint-products', () => ({
  getEndpointProductIds: vi.fn(async () => []),
  getEndpointProductIdsMap: vi.fn(async () => ({})),
  setEndpointProducts: vi.fn(async () => ({ ok: true })),
}));
import { POST } from '@/app/api/v1/webhooks/route';
import { PATCH } from '@/app/api/v1/webhooks/[id]/route';

const id = 'ca4d8bda-014e-46b7-a3eb-13cbf1e250af';
const spaced = '  https://hooks.example.com/sellf  ';
const webhook = { id, url: 'https://hooks.example.com/sellf', secret: `whsec_${'9'.repeat(32)}`, events: ['purchase.completed'], created_at: '2026-10-15T00:00:00Z' };
let query: Record<string, ReturnType<typeof vi.fn>>;

describe('webhook address spaces', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.validate.mockResolvedValue({ valid: true });
    mocks.authenticate.mockResolvedValue({ supabase: { from: mocks.from, rpc: vi.fn(async () => ({ data: null, error: null })) } });
    query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [webhook], error: null }),
      single: vi.fn().mockResolvedValue({ data: webhook, error: null }),
      then: vi.fn((resolve: (value: unknown) => unknown) => resolve({ count: 0, data: [], error: null })),
    };
    mocks.from.mockReturnValue(query);
  });

  it('trims the address on update', async () => {
    const response = await PATCH(new NextRequest(`http://localhost/api/v1/webhooks/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: spaced }),
    }), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
    expect(mocks.validate).toHaveBeenCalledWith('https://hooks.example.com/sellf');
    expect(query.update).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://hooks.example.com/sellf' }));
  });

  it('trims the address on create', async () => {
    await POST(new NextRequest('http://localhost/api/v1/webhooks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: spaced, events: ['purchase.completed'] }),
    }));
    expect(mocks.validate).toHaveBeenCalledWith('https://hooks.example.com/sellf');
    expect(query.insert).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://hooks.example.com/sellf' }));
  });
});
