/** The API refuses an explicitly empty permission list; a missing field still means full access. */
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const inserted: { scopes: string[] }[] = [];
const q = { insert: (row: { scopes: string[] }) => { inserted.push(row); return q; }, select: () => q, eq: () => q,
  single: async () => ({ data: { id: 'row' }, error: null }) };
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from: () => q }) }));
vi.mock('@/lib/supabase/admin', () => ({ createPlatformClient: () => ({ from: () => q }), createAdminClient: () => ({ from: () => q }) }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: async () => ({ user: { id: 'admin' } }) }));
vi.mock('@/lib/license/resolve', () => ({ resolveCurrentTier: async () => 'pro', checkFeature: async () => true }));
import { POST } from '@/app/api/v1/api-keys/route';
import { ALL_SCOPES } from '@/lib/api/api-keys';

const create = (body: object) => POST(new NextRequest('http://localhost:3000/api/v1/api-keys',
  { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify(body) }));
beforeEach(() => { inserted.length = 0; });

it('refuses an empty permission list', async () => {
  expect((await create({ name: 'Key', scopes: [] })).status).toBe(400);
  expect(inserted).toHaveLength(0);
});
it('gives full access when the field is missing', async () => {
  expect((await create({ name: 'Key' })).status).toBe(201);
  expect(inserted[0].scopes).toEqual([...ALL_SCOPES]);
});
