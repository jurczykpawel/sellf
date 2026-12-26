/** The users list carries only the profile fields the panel shows, whatever a sign-up stored. */
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));
vi.mock('@/lib/auth-server', () => ({ requireAdminApi: async () => ({}) }));
import { GET } from '@/app/api/users/route';

it('returns full_name, avatar_url and name only', async () => {
  const db = createAdminClient();
  const email = `metadata-${randomUUID()}@example.com`;
  const { data } = await db.auth.admin.createUser({ email, email_confirm: true,
    user_metadata: { full_name: 'Ala', avatar_url: 'a.png', name: 'ala', extra: 'x'.repeat(5000) } });
  try {
    const body = await (await GET(new NextRequest(`http://localhost/api/users?search=${email}`))).json();
    expect(body.users.map((u: { raw_user_meta_data: unknown }) => u.raw_user_meta_data))
      .toEqual([{ full_name: 'Ala', avatar_url: 'a.png', name: 'ala' }]);
  } finally {
    await db.auth.admin.deleteUser(data.user!.id);
  }
});
