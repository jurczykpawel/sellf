/** POST /api/admin/products/:id/sale-counter: admin only, resets through the audited RPC. */
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/admin/products/[id]/sale-counter/route';

const m = vi.hoisted(() => ({ admin: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: m.rpc }) }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: m.admin }));

const ID = 'aaaaaaaa-1111-4111-a111-111111111111';
const call = (id = ID) => POST(new NextRequest(`http://localhost/api/admin/products/${id}/sale-counter`, { method: 'POST' }), { params: Promise.resolve({ id }) });

beforeEach(() => { vi.resetAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });

it.each([['Unauthorized', 401], ['Forbidden', 403]] as const)('maps %s and resets nothing', async (message, status) => {
  m.admin.mockRejectedValue(new Error(message));
  expect((await call()).status).toBe(status);
  expect(m.rpc).not.toHaveBeenCalled();
});

it('resets the counter as the signed-in admin', async () => {
  m.admin.mockResolvedValue({ user: { id: 'admin-1' } });
  m.rpc.mockResolvedValue({ data: 7, error: null });
  const response = await call();
  expect(m.rpc).toHaveBeenCalledWith('reset_sale_quantity_sold', { p_product_id: ID, p_performed_by: 'admin-1' });
  expect(await response.json()).toEqual({ data: { previous: 7, sale_quantity_sold: 0 } });
});

it('answers 404 for an unknown product and 400 for a malformed id', async () => {
  m.admin.mockResolvedValue({ user: { id: 'admin-1' } });
  m.rpc.mockResolvedValue({ data: null, error: { code: 'P0002', message: 'Product not found' } });
  const missing = await call();
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Product not found' } });
  expect((await call('nope')).status).toBe(400);
});
