import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptHeaderMap } from '@/lib/webhooks/custom-headers';

const sent = vi.hoisted(() => ({ headers: undefined as Record<string, string> | undefined, failure: undefined as Error | undefined }));
vi.mock('undici', () => ({
  fetch: vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
    sent.headers = init.headers;
    if (sent.failure) throw sent.failure;
    return { ok: true, status: 200, text: async () => 'ok' };
  }),
}));
vi.mock('@/lib/security/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/security/safe-fetch')>()),
  getSsrfSafeAgent: vi.fn(() => undefined),
}));
vi.mock('@/lib/validations/webhook', () => ({ validateWebhookUrlAsync: vi.fn(async () => ({ valid: true })) }));

import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';

const endpoint = { id: 'e1', url: 'https://example.com/hook', secret: 's' };
beforeEach(() => { sent.headers = undefined; sent.failure = undefined; process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64'); });

describe('webhook delivery transport details (W429-8, W429-10)', () => {
  it('identifies itself as Sellf, not as the HTTP library', async () => {
    await WebhookDispatcher.dispatch(endpoint, 'purchase.completed', { a: 1 }, { attemptCount: 1 });
    expect(sent.headers!['User-Agent']).toMatch(/^Sellf-Webhooks\/\d/);
  });

  it('lets the seller replace the User-Agent with a custom header', async () => {
    const custom_headers_encrypted = await encryptHeaderMap({ 'User-Agent': 'my-receiver-allowlist/1' });
    await WebhookDispatcher.dispatch({ ...endpoint, custom_headers_encrypted }, 'purchase.completed', {}, { attemptCount: 1 });
    expect(sent.headers!['User-Agent']).toBe('my-receiver-allowlist/1');
  });

  it('says that an endpoint answered with a redirect instead of a bare "fetch failed"', async () => {
    sent.failure = Object.assign(new TypeError('fetch failed'), { cause: new Error('unexpected redirect') });
    const result = await WebhookDispatcher.dispatch(endpoint, 'product.updated', {}, { attemptCount: 1 });
    expect(result.ok).toBe(false);
    expect(result.errorMessage).toMatch(/redirect/i);
    expect(result.errorMessage).toMatch(/not followed|final URL/i);
    // Events that carry buyer data still reveal nothing about the transport.
    expect((await WebhookDispatcher.dispatch(endpoint, 'purchase.completed', {}, { attemptCount: 1 })).errorMessage).toBe('Delivery unavailable');
  });
});
