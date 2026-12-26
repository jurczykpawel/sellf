/** A refused import revert names buyers only to a key that may read buyer data. @see src/app/api/v1/imports/[id]/revert/route.ts */
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ scopes: [] as string[] }));
const BLOCKER = { kind: 'account', id: 'a1', source_ref: 'c1', email: 'anna@example.com' };
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: async () => ({ admin: { userId: 'u1' }, scopes: auth.scopes }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: async () => ({ data: { reverted: false, blockers: [BLOCKER] }, error: null }) }) }));

import { FULL_ACCESS_SCOPES } from '@/lib/api/scope-constants';
import { POST } from '@/app/api/v1/imports/[id]/revert/route';

const ID = '00000000-0000-4000-8000-000000000001';
async function refusal(scopes: string[]) {
  auth.scopes = scopes;
  const response = await POST(new NextRequest(`http://localhost/api/v1/imports/${ID}/revert`, { method: 'POST' }), { params: Promise.resolve({ id: ID }) });
  expect(response.status).toBe(409);
  return (await response.json()).error.details.blockers;
}

describe('a refused import revert', () => {
  beforeEach(() => { auth.scopes = []; });
  it('names the blocker without the e-mail to a key without a buyer-data scope', async () => {
    expect(await refusal(['imports:write'])).toEqual([{ kind: 'account', id: 'a1', source_ref: 'c1' }]);
  });
  it.each([
    ['full access', [...FULL_ACCESS_SCOPES]],
    ['users:read', ['imports:write', 'users:read']],
    ['payments:read', ['imports:write', 'payments:read']],
  ])('answers in full to a key with %s', async (_name, scopes) => {
    expect(await refusal(scopes)).toEqual([BLOCKER]);
  });
});
