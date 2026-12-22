import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const rpcMock = vi.fn();
const rows: Record<string, unknown>[] = [];
const selected = vi.fn();
const platformFrom = vi.fn((table: string) => {
  if (table === 'admin_users') {
    return {
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: { id: 'admin-row-1', user_id: 'admin-1' }, error: null }),
        }),
      }),
    };
  }
  if (table === 'api_keys') {
    return {
      select: () => ({
        eq: () => ({ single: () => Promise.resolve({ data: { name: 'Test Key' }, error: null }) }),
      }),
      update: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }),
    };
  }
  throw new Error(`unexpected table ${table}`);
});

function makePaymentsChain() {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = (fields: string) => { selected(fields); return chain; };
  chain.eq = self;
  chain.ilike = self;
  chain.gte = self;
  chain.lt = self;
  chain.lte = self;
  chain.in = self;
  chain.order = self;
  chain.limit = self;
  chain.then = (resolve: (v: { data: unknown[]; error: null }) => void) =>
    resolve({ data: rows, error: null });
  return chain;
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }) },
    from: vi.fn(),
  })),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({ from: vi.fn(() => makePaymentsChain()) })),
  createPlatformClient: vi.fn(() => ({ rpc: rpcMock, from: platformFrom })),
}));

vi.mock('@/lib/rate-limiting', () => ({
  checkRateLimit: vi.fn().mockResolvedValue(true),
  checkRateLimitForIdentifier: vi.fn().mockResolvedValue(true),
  getRateLimitIdentifier: vi.fn(),
}));

import { GET } from '@/app/api/v1/payments/route';
import { _resetApiKeyAuthCacheForTests } from '@/lib/api/middleware';

function makeKey(seed: string): string {
  const hex = seed.padEnd(64, '0').slice(0, 64).replace(/[^0-9a-f]/g, '0');
  return `sf_test_${hex}`;
}

function makeRequest(key: string, query = ''): NextRequest {
  const headers = new Headers();
  headers.set('authorization', `Bearer ${key}`);
  return new NextRequest(`http://localhost/api/v1/payments${query}`, { method: 'GET', headers });
}

function mockKeyScopes(scopes: string[]) {
  rpcMock.mockResolvedValueOnce({
    data: [{
      key_id: 'key-1',
      admin_user_id: 'admin-row-1',
      scopes,
      rate_limit_per_minute: 60,
      is_valid: true,
      rejection_reason: null,
    }],
    error: null,
  });
}

beforeEach(() => {
  rpcMock.mockReset(); rows.length = 0; selected.mockClear();
  _resetApiKeyAuthCacheForTests();
});

describe('GET /api/v1/payments — scope gate', () => {
  it('allows a key with only payments:read', async () => {
    mockKeyScopes(['payments:read']);
    const res = await GET(makeRequest(makeKey('a')));
    expect(res.status).toBe(200);
  });

  it('rejects a key with only analytics:read', async () => {
    mockKeyScopes(['analytics:read']);
    const res = await GET(makeRequest(makeKey('b')));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe('FORBIDDEN');
  });

  it('rejects a key with neither scope', async () => {
    mockKeyScopes(['products:read']);
    const res = await GET(makeRequest(makeKey('c')));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe('FORBIDDEN');
  });
});

it('provides notice reservation times for the seller retry controls', async () => {
  mockKeyScopes(['payments:read']);
  const times = { transfer_mail_sent_at: '2026-11-24T12:00:00Z', reminder_mail_sent_at: null, cancelled_mail_sent_at: null, transfer_paid_mail_sent_at: null };
  rows.push({ id: 'payment-1', created_at: '2026-11-24T11:00:00Z', products: null, ...times });
  const response = await GET(makeRequest(makeKey('d')));
  expect(response.status).toBe(200);
  expect((await response.json()).data[0]).toMatchObject(times);
  for (const key of Object.keys(times)) expect(selected.mock.calls[0][0]).toContain(key);
});

it.each([['date_from', 'notadate'], ['date_to', 'notadate'], ['date_from', '1'], ['date_to', 'December 1, 2026']])('refuses %s=%s, which is not an ISO 8601 date, instead of guessing', async (param, value) => {
  mockKeyScopes(['payments:read']);
  const response = await GET(makeRequest(makeKey('e'), `?${param}=${encodeURIComponent(value)}`));
  expect(response.status).toBe(400);
  expect((await response.json()).error.details).toEqual({ [param]: ['invalid'] });
});

it.each(['2026-12-01', '2026-12-01T10:00:00Z', '2026-12-01T10:00:00.123+02:00'])('accepts the ISO 8601 date %s', async value => {
  mockKeyScopes(['payments:read']);
  const response = await GET(makeRequest(makeKey('f'), `?date_from=${encodeURIComponent(value)}`));
  expect(response.status).toBe(200);
});
