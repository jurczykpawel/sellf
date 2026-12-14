/**
 * Creating an endpoint stores only the encrypted signing secret and returns the
 * readable value once, in the create response.
 *
 * @see src/app/api/v1/webhooks/route.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { decryptWebhookSecret } from '@/lib/webhooks/signing-secret';

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/api', async (actual) => ({
  ...(await actual<typeof import('@/lib/api')>()), authenticate: mocks.authenticate,
}));
vi.mock('@/lib/validations/webhook', async (actual) => ({
  ...(await actual<typeof import('@/lib/validations/webhook')>()),
  validateWebhookUrlForSave: vi.fn(async () => ({ valid: true })),
}));
vi.mock('@/lib/license/resolve', async (actual) => ({
  ...(await actual<typeof import('@/lib/license/resolve')>()), checkFeature: vi.fn(async () => true),
}));
import { POST } from '@/app/api/v1/webhooks/route';

let inserted: Record<string, unknown> | undefined;
function create() {
  return POST(new NextRequest('http://localhost/api/v1/webhooks', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://hooks.example.com/sellf', events: ['purchase.completed'] }),
  }));
}

describe('webhook endpoint creation', () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.clearAllMocks();
    inserted = undefined;
    vi.stubEnv('APP_ENCRYPTION_KEY', Buffer.alloc(32, 3).toString('base64'));
    const query = {
      select: vi.fn().mockReturnThis(),
      insert: vi.fn((row: Record<string, unknown>) => { inserted = row; return query; }),
      single: vi.fn(async () => ({
        data: { id: 'ca4d8bda-014e-46b7-a3eb-13cbf1e250af', url: 'https://hooks.example.com/sellf', events: ['purchase.completed'], ...inserted },
        error: null,
      })),
      then: vi.fn((resolve: (value: unknown) => unknown) => resolve({ count: 0, data: [], error: null })),
    };
    mocks.from.mockReturnValue(query);
    mocks.authenticate.mockResolvedValue({ supabase: { from: mocks.from } });
  });

  it('stores the encrypted secret and returns the readable one once', async () => {
    const response = await create();
    expect(response.status).toBe(201);
    const { data } = await response.json();
    expect(data.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
    const stored = String(inserted?.secret);
    expect(stored.startsWith('enc:v1:')).toBe(true);
    expect(stored).not.toContain(data.secret);
    expect(await decryptWebhookSecret(stored)).toBe(data.secret);
  });

  it('creates nothing when encryption is not configured', async () => {
    vi.stubEnv('APP_ENCRYPTION_KEY', 'invalid');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await create();
    expect(response.status).toBe(500);
    expect(inserted).toBeUndefined();
    const body = await response.text();
    expect(body).not.toContain('APP_ENCRYPTION_KEY');
    expect(body).not.toContain('whsec_');
    expect(errors.mock.calls.flat().join(' ')).toContain('APP_ENCRYPTION_KEY');
    errors.mockRestore();
  });
});
