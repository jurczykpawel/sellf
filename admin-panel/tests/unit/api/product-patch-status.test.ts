/** PATCH cannot archive a product; it names the archive and restore operations instead of ignoring the field. */
import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/api', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/api')>(), authenticate: mocks.authenticate }));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));
import { PATCH } from '@/app/api/v1/products/[id]/route';

const id = 'aaaaaaaa-0000-4000-a000-000000000001';
it.each(['archived', 'active'])('refuses status=%s with the operation to use', async (status) => {
  mocks.authenticate.mockResolvedValue({ scopes: ['users:read'], method: 'session', admin: { userId: id }, supabase: { from: mocks.from, rpc: mocks.rpc } });
  const response = await PATCH(new NextRequest(`http://localhost/api/v1/products/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }), { params: Promise.resolve({ id }) });
  expect(response.status).toBe(400);
  expect((await response.json()).error.message).toMatch(/DELETE \/api\/v1\/products\/\{id\}.*restore/);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
