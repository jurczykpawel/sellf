/** Panel pages: a signed-in buyer who opens the panel lands in their own area. @see src/lib/auth-server.ts */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ user: null as { id: string; email: string } | null, admin: null as { id: string } | null }));

vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => { throw new Error(`redirect:${path}`); }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: h.user }, error: null }) },
    from: () => {
      const query = { select: () => query, eq: () => query, single: async () => ({ data: h.admin, error: h.admin ? null : { code: 'PGRST116' } }) };
      return query;
    },
  })),
}));

import { redirect } from 'next/navigation';
import { verifyAdminAccess } from '@/lib/auth-server';

describe('verifyAdminAccess', () => {
  beforeEach(() => { vi.mocked(redirect).mockClear(); h.user = { id: 'u1', email: 'buyer@example.com' }; h.admin = null; });

  it('sends a signed-in buyer to their purchases without logging a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(verifyAdminAccess()).rejects.toThrow('redirect:/my-products');
      expect(warn).not.toHaveBeenCalled();
    } finally { warn.mockRestore(); }
  });

  it('sends a visitor without a session to login', async () => {
    h.user = null;
    await expect(verifyAdminAccess()).rejects.toThrow('redirect:/login');
  });

  it('returns the administrator', async () => {
    h.admin = { id: 'a1' };
    await expect(verifyAdminAccess()).resolves.toMatchObject({ id: 'u1' });
  });
});
