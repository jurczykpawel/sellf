/**
 * Webhook signing secrets: shown in full once (create, rotate), masked on every read.
 *
 * A key with only `webhooks:read` must not learn a secret it could forge deliveries
 * with (REG-2026-12-10-rc7-E3-B3). Deliveries keep signing with the full stored
 * secret; the HTTP layer is mocked as in webhook-test-endpoint-customization.test.ts.
 *
 * @see src/lib/webhooks/mask.ts
 * @see src/app/api/v1/webhooks/route.ts
 * @see src/app/api/v1/webhooks/[id]/rotate-secret/route.ts
 */
import { createHmac } from 'crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  cleanup, createScopedApiKey, deleteScopedApiKey, get, getWithKey, patch, post, postAsAdmin, requestAsAdmin,
} from './setup';

const captured: { headers?: Record<string, string>; body?: string } = {};
vi.mock('undici', () => ({
  fetch: vi.fn(async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    captured.headers = init.headers;
    captured.body = init.body;
    return { ok: true, status: 200, text: async () => 'ok' };
  }),
}));
vi.mock('@/lib/security/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/security/safe-fetch')>()),
  getSsrfSafeAgent: vi.fn(() => undefined),
}));
vi.mock('@/lib/validations/webhook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/validations/webhook')>()),
  validateWebhookUrlAsync: vi.fn(async () => ({ valid: true })),
}));
const { WebhookService } = await import('@/lib/services/webhook-service');

interface Webhook { id: string; secret: string }
interface Envelope<T> { data: T }

const masked = (secret: string) => `whsec_…${secret.slice(-4)}`;

function expectSignedWith(secret: string) {
  const header = captured.headers?.['X-Sellf-Signature'] ?? captured.headers?.['x-sellf-signature'];
  const [, t, v1] = /^t=(\d+),v1=([0-9a-f]+)$/.exec(header ?? '') ?? [];
  expect(v1).toBe(createHmac('sha256', secret).update(`${t}.${captured.body}`).digest('hex'));
}

describe('webhook signing secret exposure', () => {
  let readKey: { id: string; plaintext: string };
  let endpoint: Webhook;

  beforeAll(async () => {
    readKey = await createScopedApiKey(['webhooks:read']);
    const created = await post<Envelope<Webhook>>('/api/v1/webhooks', {
      url: `https://example.com/secret-mask-${Date.now()}`, events: ['purchase.completed'], is_active: false,
    });
    expect(created.status).toBe(201);
    expect(created.headers.get('cache-control')).toContain('no-store');
    endpoint = created.data.data;
  });

  afterAll(async () => {
    await deleteScopedApiKey(readKey.id);
    await cleanup({ webhooks: [endpoint.id] });
  });

  it('returns the full secret once in the create response', () => {
    expect(endpoint.secret).toMatch(/^whsec_[0-9a-f]{32,}$/);
  });

  it('masks the secret for a read-only key in the list and the details', async () => {
    const list = await getWithKey<Envelope<Webhook[]>>('/api/v1/webhooks', readKey.plaintext);
    expect(list.status).toBe(200);
    expect(list.data.data.find((w) => w.id === endpoint.id)?.secret).toBe(masked(endpoint.secret));
    expect(JSON.stringify(list.data)).not.toContain(endpoint.secret);

    const details = await getWithKey<Envelope<Webhook>>(`/api/v1/webhooks/${endpoint.id}`, readKey.plaintext);
    expect(details.status).toBe(200);
    expect(details.data.data.secret).toBe(masked(endpoint.secret));
  });

  it('masks the secret for an admin session and in the update response', async () => {
    const list = await requestAsAdmin<Envelope<Webhook[]>>('GET', '/api/v1/webhooks');
    expect(list.status).toBe(200);
    expect(list.data.data.find((w) => w.id === endpoint.id)?.secret).toBe(masked(endpoint.secret));

    const updated = await patch<Envelope<Webhook>>(`/api/v1/webhooks/${endpoint.id}`, { description: 'masked' });
    expect(updated.status).toBe(200);
    expect(updated.data.data.secret).toBe(masked(endpoint.secret));
  });

  it('signs deliveries with the full secret created with the endpoint', async () => {
    const result = await WebhookService.testEndpoint(endpoint.id, 'test.event');
    expect(result.success).toBe(true);
    expectSignedWith(endpoint.secret);
  });

  it('returns the full secret once on rotation, masks it afterwards and signs with it', async () => {
    const rotated = await postAsAdmin<Envelope<Webhook>>(`/api/v1/webhooks/${endpoint.id}/rotate-secret`, {});
    expect(rotated.status).toBe(200);
    const secret = rotated.data.data.secret;
    expect(secret).toMatch(/^whsec_[0-9a-f]{64}$/);

    const details = await get<Envelope<Webhook>>(`/api/v1/webhooks/${endpoint.id}`);
    expect(details.data.data.secret).toBe(masked(secret));
    const readOnly = await getWithKey<Envelope<Webhook>>(`/api/v1/webhooks/${endpoint.id}`, readKey.plaintext);
    expect(readOnly.data.data.secret).toBe(masked(secret));

    await WebhookService.testEndpoint(endpoint.id, 'test.event');
    expectSignedWith(secret);
  });

  it('refuses rotation to a read-only key', async () => {
    const response = await fetch(`${process.env.TEST_API_URL || 'http://localhost:3777'}/api/v1/webhooks/${endpoint.id}/rotate-secret`, {
      method: 'POST', headers: { 'X-API-Key': readKey.plaintext },
    });
    expect(response.status).toBe(403);
  });
});
