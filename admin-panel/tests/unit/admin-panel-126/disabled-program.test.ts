/** The terms of a switched-off partner program are not read by applicants. */
import { expect, it, vi } from 'vitest';
const rows = vi.hoisted(() => ({ enabled: true, member: null as null | { status: string; is_partner: boolean } }));
vi.mock('next/cache', () => ({ unstable_noStore: vi.fn(), revalidatePath: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u', email: 'a@example.com', email_confirmed_at: 'x' } } }) } }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (table: string) => {
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ error: null, data: table === 'affiliate_programs'
    ? { enabled: rows.enabled, terms_version: 'v2-draft', terms: { en: 'Draft', pl: 'Szkic' } } : rows.member }) };
  return q;
} }) }));
import { getApplicationProgram } from '@/lib/affiliates/admin/actions';

it('returns only that it is off', async () => {
  rows.enabled = false; rows.member = null;
  expect((await getApplicationProgram()).data).toEqual({ enabled: false, applicationStatus: null });
  rows.member = { status: 'approved', is_partner: true };
  expect((await getApplicationProgram()).data).toEqual({ enabled: false, applicationStatus: 'approved' });
});
it('returns the terms of an enabled program', async () => {
  rows.enabled = true; rows.member = null;
  expect((await getApplicationProgram()).data).toMatchObject({ enabled: true, terms_version: 'v2-draft' });
});
