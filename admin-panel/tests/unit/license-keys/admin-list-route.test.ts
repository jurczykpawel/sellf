import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mock = vi.hoisted(() => ({ db: vi.fn() }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApiWithRequest: async () => ({ user: { id: 'admin' } }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mock.db }));
import { GET } from '@/app/api/admin/licenses/route';

it.each([null, { name: 'Updated product', license_tier: 'basic' }])('lists the original license tier without sending its token: %j', async products => {
  const license_key = `${Buffer.from(JSON.stringify({ v: 1, kid: 'key', product: 'product', email: 'buyer@example.com', order: 'order', tier: 'pro', iat: 1, exp: null })).toString('base64url')}.signature`;
  const rows = [{ id: 'license', license_key, products }];
  mock.db.mockReturnValue({ from: (table: string) => {
    const chain = { select: () => chain, eq: () => chain, in: () => chain, is: () => chain, order: () => chain, range: () => chain, then: (resolve: (value: unknown) => void) => resolve({ data: table === 'issued_licenses' ? rows : [], error: null, count: 1 }) };
    return chain;
  } });
  const response = await GET(new NextRequest('http://localhost/api/admin/licenses'));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.licenses[0].tier).toBe('pro');
  expect(body.licenses[0]).not.toHaveProperty('license_key');
  expect(JSON.stringify(body)).not.toContain(license_key);
});

it('reports how many other active licenses of the same order a revoke would also disable (#137)', async () => {
  const rows = [{ id: 'a', order_id: 'o1', revoked_at: null, license_key: null, products: null }, { id: 'b', order_id: 'o2', revoked_at: null, license_key: null, products: null }];
  const active = [{ order_id: 'o1', products: { name: 'Course' } }, { order_id: 'o1', products: { name: 'Ebook' } }, { order_id: 'o1', product_name: 'Bonus', products: null }, { order_id: 'o2', products: { name: 'Solo' } }];
  mock.db.mockReturnValue({ from: (table: string) => {
    let isSiblingQuery = false;
    const chain: Record<string, unknown> = { select: (cols: string) => { isSiblingQuery = cols.startsWith('order_id'); return chain; }, eq: () => chain, in: () => chain, is: () => chain, order: () => chain, range: () => chain,
      then: (resolve: (value: unknown) => void) => resolve({ data: table !== 'issued_licenses' ? [] : isSiblingQuery ? active : rows, error: null, count: 2 }) };
    return chain;
  } });
  const body = await (await GET(new NextRequest('http://localhost/api/admin/licenses'))).json();
  expect(body.licenses.map((l: { other_licenses_of_order: number }) => l.other_licenses_of_order)).toEqual([2, 0]);
  expect(body.licenses.map((l: { order_products: string[] }) => l.order_products)).toEqual([['Course', 'Ebook', 'Bonus'], ['Solo']]);
});
