/** The delivery list marks deliveries created before the endpoint address changed (refused on Replay). */
import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/api', async actual => ({ ...await actual<typeof import('@/lib/api')>(), authenticate: mocks.authenticate }));
import { GET } from '@/app/api/v1/webhooks/logs/route';
import { API_SCOPES } from '@/lib/api';

it('marks only deliveries older than the address change', async () => {
  const endpoint = { id: 'e', url: 'https://hooks.example.com/new', description: null, is_active: true, url_changed_at: '2026-12-12T12:00:00Z' };
  const logs = [{ id: 'old', created_at: '2026-12-12T11:00:00Z', endpoint }, { id: 'new', created_at: '2026-12-12T13:00:00Z', endpoint }];
  const query = { select: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn(async () => ({ data: logs, error: null })) };
  mocks.from.mockReturnValue(query); mocks.authenticate.mockResolvedValue({ supabase: { from: mocks.from }, scopes: [API_SCOPES.USERS_READ] });
  const body = await (await GET(new NextRequest('http://localhost/api/v1/webhooks/logs'))).json();
  expect(body.data.map((log: { id: string; endpoint_url_changed: boolean }) => [log.id, log.endpoint_url_changed])).toEqual([['old', true], ['new', false]]);
  expect(query.select.mock.calls[0][0]).toContain('url_changed_at');
});
