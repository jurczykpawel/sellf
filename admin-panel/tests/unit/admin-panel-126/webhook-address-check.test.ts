/** The address check has a deadline and does not describe the internal network. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock('node:dns/promises', () => ({ default: dns, ...dns }));
vi.mock('undici', () => ({ fetch: vi.fn() }));
const route = vi.hoisted(() => ({ method: 'api_key' }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(),
  authenticate: async () => ({ method: route.method, supabase: {} }) }));
vi.mock('@/lib/license/resolve', () => ({ checkFeature: async () => true }));
import { NextRequest } from 'next/server';
import { validateWebhookUrlAsync } from '@/lib/validations/webhook';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { POST } from '@/app/api/v1/webhooks/route';

const url = 'https://hooks.example-target.com/x';
beforeEach(() => { dns.resolve4.mockReset().mockResolvedValue(['10.1.2.3']); dns.resolve6.mockReset().mockRejectedValue(new Error('NODATA')); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('keeps the internal address in the server log only', async () => {
  const result = await validateWebhookUrlAsync(url);
  expect(result.reason).toBe('resolves_private');
  expect(result.error).not.toContain('10.1.2.3');
  expect(vi.mocked(console.warn).mock.calls.flat().join()).toContain('10.1.2.3');
});
it('fails an attempt after 5 s of a silent name server', async () => {
  dns.resolve4.mockReturnValue(new Promise(() => {}));
  dns.resolve6.mockReturnValue(new Promise(() => {}));
  vi.useFakeTimers();
  let result: unknown;
  void WebhookDispatcher.dispatch({ id: 'e', url, secret: 'whsec_x' }, 'test.event', {}, { attemptCount: 1 }).then(r => { result = r; });
  await vi.advanceTimersByTimeAsync(5100);
  expect(result).toMatchObject({ ok: false, httpStatus: 408, errorMessage: 'Request timed out (5s)' });
});
const save = async () => (await (await POST(new NextRequest('http://localhost/api/v1/webhooks', { method: 'POST', body: JSON.stringify({ url, events: ['purchase.completed'] }) }))).json()).error;
const causes = [['resolves_private', ['10.1.2.3']], ['no_dns_records', []], ['unresolvable', null]] as const;
const answer = (addresses: readonly string[] | null) => {
  if (addresses) dns.resolve4.mockResolvedValue([...addresses]);
  else dns.resolve4.mockImplementation(() => { throw new Error('boom'); });
};
it('gives an API key one reason for every unusable name', async () => {
  route.method = 'api_key';
  const seen = [];
  for (const [, addresses] of causes) { answer(addresses); seen.push(await save()); }
  expect(new Set(seen.map(e => JSON.stringify([e.message, e.details]))).size).toBe(1);
});
it.each(causes)('tells the administrator %s', async (reason, addresses) => {
  route.method = 'session'; answer(addresses);
  expect((await save()).details.url_reason).toEqual([reason]);
});
