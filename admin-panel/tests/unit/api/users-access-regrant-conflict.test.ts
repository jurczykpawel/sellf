/**
 * A repeated grant after a revoked license changes the access through updateGrantAccess, like PATCH.
 * The two refusals that change nothing (no active signing key, the access changed at the same time)
 * answer 409 with the PATCH error shape on both access routes, never a generic 500.
 * @see src/app/api/v1/users/[id]/access/route.ts
 * @see src/app/api/users/[id]/access/route.ts
 * @see src/lib/license-keys/access.ts (grantAccessConflict)
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { ADMIN_ID, USER_ID, PRODUCT_ID } = vi.hoisted(() => ({
  ADMIN_ID: '11111111-1111-4111-8111-111111111111',
  USER_ID: '22222222-2222-4222-8222-222222222222',
  PRODUCT_ID: '33333333-3333-4333-8333-333333333333',
}));

const m = vi.hoisted(() => ({ updateGrantAccess: vi.fn(), issueAccessLicense: vi.fn() }));

function tableClient() {
  return {
    from(table: string) {
      const row = table === 'products'
        ? { id: PRODUCT_ID, name: 'Course', is_active: true, issue_license_on_purchase: true }
        : { id: 'access-1', product_id: PRODUCT_ID, license_requested: true };
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.single = async () => ({ data: row, error: null });
      chain.maybeSingle = chain.single;
      return chain;
    },
  };
}

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => tableClient(), createPlatformClient: () => tableClient() }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: vi.fn().mockResolvedValue({ user: { id: ADMIN_ID, email: 'admin@example.com' } }) }));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/api')>(),
  authenticate: vi.fn(async () => ({ method: 'api_key', apiKey: { id: 'key-1' }, admin: { userId: ADMIN_ID }, scopes: ['users:write', 'licenses:write'], supabase: tableClient() })),
}));
vi.mock('@/lib/license-keys/access', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/license-keys/access')>(),
  grantLicenseWasRevoked: vi.fn().mockResolvedValue(true),
  updateGrantAccess: m.updateGrantAccess,
  issueAccessLicense: m.issueAccessLicense,
}));

import { POST as panelPost } from '@/app/api/users/[id]/access/route';
import { POST as apiPost } from '@/app/api/v1/users/[id]/access/route';

const params = { params: Promise.resolve({ id: USER_ID }) };
const body = JSON.stringify({ product_id: PRODUCT_ID, access_duration_days: 30 });
const panelRegrant = () => panelPost(new NextRequest(`http://localhost/api/users/${USER_ID}/access`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body,
}), params);
const apiRegrant = () => apiPost(new NextRequest(`http://localhost/api/v1/users/${USER_ID}/access`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body,
}), params);

const signingKeyMissing = { code: 'LICENSE_SIGNING_KEY_MISSING', message: 'The access carries a license and the seller has no active license signing key (Settings → License), so the access was not changed.' };
const changedMeanwhile = { code: 'PT409', message: 'Access license changed meanwhile' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('repeated grant after a revoked license', () => {
  it('API v1 answers 409 LICENSE_SIGNING_KEY_MISSING without an active signing key', async () => {
    m.updateGrantAccess.mockResolvedValueOnce({ data: null, error: signingKeyMissing });
    const response = await apiRegrant();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatchObject({ code: 'LICENSE_SIGNING_KEY_MISSING', message: expect.stringContaining('signing key') });
    expect(m.issueAccessLicense).not.toHaveBeenCalled();
  });

  it('API v1 answers 409 CONFLICT when the access changed at the same time', async () => {
    m.updateGrantAccess.mockResolvedValueOnce({ data: null, error: changedMeanwhile });
    const response = await apiRegrant();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('read it again') });
  });

  it('the panel answers 409 with the same codes for the admin message', async () => {
    m.updateGrantAccess.mockResolvedValueOnce({ data: null, error: signingKeyMissing });
    const missing = await panelRegrant();
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({ error_code: 'LICENSE_SIGNING_KEY_MISSING', error: expect.stringContaining('signing key') });

    m.updateGrantAccess.mockResolvedValueOnce({ data: null, error: changedMeanwhile });
    const changed = await panelRegrant();
    expect(changed.status).toBe(409);
    expect((await changed.json()).error_code).toBe('CONFLICT');
    expect(m.issueAccessLicense).not.toHaveBeenCalled();
  });

  it('any other failure stays a 500', async () => {
    m.updateGrantAccess.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'boom' } });
    expect((await apiRegrant()).status).toBe(500);
    expect((await panelRegrant()).status).toBe(500);
  });
});
