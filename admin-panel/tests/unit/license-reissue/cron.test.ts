/** The cron entry point of the new-license worker, for deployments without a persistent process. */
import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => {
  const result = { data: [], error: null };
  const chain: Record<string, unknown> = { then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve) };
  for (const step of ['select', 'eq', 'is', 'or', 'order', 'limit']) chain[step] = () => chain;
  return chain;
});
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc, from: () => query }), createPlatformClient: vi.fn() }));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimitForIdentifier: vi.fn(async () => true) }));
import { GET } from '@/app/api/cron/route';

const run = () => {
  vi.stubEnv('CRON_SECRET', 'test-cron-key');
  return GET(new NextRequest('http://localhost/api/cron?job=license-reissue', { headers: { Authorization: 'Bearer test-cron-key' } }));
};
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it('runs one cycle of the worker', async () => {
  rpc.mockResolvedValue({ data: [], error: null });
  const response = await run();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ job: 'license-reissue', processed: 0, errors: 0 });
  expect(rpc).toHaveBeenCalledWith('licenses_due_reissue', { p_limit: 25 });
});

it('reports a cycle the database refused', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  rpc.mockResolvedValue({ data: null, error: { message: 'database unavailable' } });
  expect(await (await run()).json()).toEqual({ job: 'license-reissue', processed: 0, errors: 1 });
});
