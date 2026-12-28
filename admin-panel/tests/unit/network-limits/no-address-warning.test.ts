/** The security audit warns when the shop's server receives no client address. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => ({ headers: {} as Record<string, string> }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(request.headers), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock('@/lib/actions/admin-auth', () => ({ withAdminClient: async (fn: (ctx: unknown) => unknown) => fn({ user: { email: undefined } }) }));

import { runSecurityAudit } from '@/lib/actions/security-audit';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const proxyCheck = async (headers: Record<string, string>) => {
  request.headers = headers;
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('TRUSTED_PROXY', 'true');
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  return (await runSecurityAudit()).checks.find(check => check.id === 'trusted-proxy');
};

describe('security audit', () => {
  it('warns when a request carries no client address', async () => {
    expect((await proxyCheck({}))?.status).toBe('warn');
  });

  it('passes when the address arrives', async () => {
    expect((await proxyCheck({ 'x-forwarded-for': '198.51.100.1' }))?.status).toBe('pass');
  });
});
