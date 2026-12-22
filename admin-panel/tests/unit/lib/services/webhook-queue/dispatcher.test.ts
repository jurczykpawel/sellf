import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('undici', () => ({
  fetch: vi.fn(),
}));
vi.mock('@/lib/security/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/security/safe-fetch')>()),
  getSsrfSafeAgent: vi.fn(() => undefined),
}));
vi.mock('@/lib/validations/webhook', () => ({
  validateWebhookUrlAsync: vi.fn(async () => ({ valid: true })),
}));

import { fetch as undiciFetch } from 'undici';
import { validateWebhookUrlAsync } from '@/lib/validations/webhook';
import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { encryptWebhookSecret } from '@/lib/webhooks/signing-secret';
import { verifyWebhookSignature } from '@/lib/services/webhook-queue/signature';

const endpoint = {
  id: 'ep_1',
  url: 'https://example.com/hook',
  secret: 'whsec_test_abc',
};

/**
 * WebhookDispatcher reads the response via readBoundedText (a ReadableStream
 * reader), not response.text() — build a mock Response backed by a real
 * stream so responseBody assertions reflect the actual code path.
 */
function mockResponse(status: number, text: string): { ok: boolean; status: number; body: ReadableStream<Uint8Array> } {
  return {
    ok: status >= 200 && status < 300,
    status,
    body: new Response(text).body!,
  };
}
const payload = {
  event: 'test.event',
  timestamp: '2026-05-23T12:00:00Z',
  data: { foo: 'bar' },
};

describe('WebhookDispatcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (validateWebhookUrlAsync as any).mockResolvedValue({ valid: true });
  });

  it.each([
    ['license.issued', {}],
    ['order.participants_needed', {}],
    ['purchase.completed', {}],
    ['lead.captured', {}],
    ['order.placed', { order: { payUrl: 'https://shop.example/pay?token=personal' } }],
    ['order.cancelled', { order: { payUrl: 'https://shop.example/pay?token=personal' } }],
    ['custom.event', { nested: [{ token: 'personal' }] }],
    ['custom.event', { licenseKey: 'personal' }],
    ['custom.event', { participantsUrl: 'personal' }],
  ])('retains only delivery metadata for %s responses', async (event, data) => {
    const outgoing = { event, data };
    for (const attemptCount of [1, 3]) {
      for (const status of [200, 503]) {
        vi.mocked(undiciFetch).mockResolvedValue(mockResponse(status, JSON.stringify(outgoing)) as never);
        const result = await WebhookDispatcher.dispatch(endpoint, event, outgoing, { attemptCount });
        expect(result.responseBody).toBeNull();
        expect(result.httpStatus).toBe(status);
        expect(result.ok).toBe(status === 200);
        const [, init] = vi.mocked(undiciFetch).mock.lastCall!;
        expect(JSON.parse(init?.body as string)).toEqual(outgoing);
      }
    }
  });

  it('uses the delivery result message for order transport errors', async () => {
    const outgoing = { data: { order: { payUrl: 'https://shop.example/pay?token=personal' } } };
    vi.mocked(undiciFetch).mockRejectedValue(new Error(JSON.stringify(outgoing)));
    const result = await WebhookDispatcher.dispatch(endpoint, 'order.placed', outgoing, { attemptCount: 2 });
    expect(result).toMatchObject({ ok: false, httpStatus: 0, responseBody: null, errorMessage: 'Delivery unavailable' });
  });

  it('signs payload with the timestamped v1 scheme (t=<unix>,v1=<hmac>) and includes required headers', async () => {
    (undiciFetch as any).mockResolvedValue(mockResponse(200, 'ok'));

    await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, { attemptCount: 1 });

    const [, init] = (undiciFetch as any).mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.headers['X-Sellf-Event']).toBe('test.event');
    expect(init.headers['X-Sellf-Signature']).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
    // The signature must verify over the exact raw body sent.
    expect(verifyWebhookSignature(endpoint.secret, init.body, init.headers['X-Sellf-Signature'])).toBe(true);
    // The unsigned, replay-exploitable timestamp header is gone (t lives in the signature).
    expect(init.headers['X-Sellf-Timestamp']).toBeUndefined();
    expect(init.redirect).toBe('error');
  });

  it.each([1, 3])('uses the rotated secret on attempt %s', async (attemptCount) => {
    vi.stubEnv('APP_ENCRYPTION_KEY', Buffer.alloc(32, 6).toString('base64'));
    try {
      const secret = 'whsec_rotated';
      const stored = await encryptWebhookSecret(secret);
      vi.mocked(undiciFetch).mockResolvedValue(mockResponse(200, 'ok') as never);
      const result = await WebhookDispatcher.dispatch({ ...endpoint, secret: stored }, 'test.event', payload, { attemptCount });
      expect(result.ok).toBe(true);
      const [, init] = vi.mocked(undiciFetch).mock.calls[0];
      const headers = init?.headers as Record<string, string>;
      expect(verifyWebhookSignature(secret, init?.body as string, headers['X-Sellf-Signature'])).toBe(true);
      expect(verifyWebhookSignature(endpoint.secret, init?.body as string, headers['X-Sellf-Signature'])).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('does not send when the stored signing secret cannot be read', async () => {
    const result = await WebhookDispatcher.dispatch({ ...endpoint, secret: 'enc:v1:invalid' }, 'test.event', payload, { attemptCount: 1 });
    expect(result.ok).toBe(false);
    expect(result.errorMessage).toBe('Signing secret decryption failed');
    expect(undiciFetch).not.toHaveBeenCalled();
  });

  it('adds X-Sellf-Retry-Attempt header when attemptCount > 1', async () => {
    (undiciFetch as any).mockResolvedValue(mockResponse(200, 'ok'));
    await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, { attemptCount: 3 });
    const [, init] = (undiciFetch as any).mock.calls[0];
    expect(init.headers['X-Sellf-Retry-Attempt']).toBe('3');
  });

  it('omits X-Sellf-Retry-Attempt header on first attempt', async () => {
    (undiciFetch as any).mockResolvedValue(mockResponse(200, 'ok'));
    await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, { attemptCount: 1 });
    const [, init] = (undiciFetch as any).mock.calls[0];
    expect(init.headers['X-Sellf-Retry-Attempt']).toBeUndefined();
  });

  it('returns ok=true and httpStatus on 2xx', async () => {
    (undiciFetch as any).mockResolvedValue(mockResponse(200, 'hello'));
    const result = await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, { attemptCount: 1 });
    expect(result.ok).toBe(true);
    expect(result.httpStatus).toBe(200);
    expect(result.responseBody).toBe('hello');
    expect(result.errorMessage).toBeNull();
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('returns ok=false and HTTP <status> error on non-2xx', async () => {
    (undiciFetch as any).mockResolvedValue(mockResponse(503, 'down'));
    const result = await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, { attemptCount: 1 });
    expect(result.ok).toBe(false);
    expect(result.httpStatus).toBe(503);
    expect(result.errorMessage).toBe('HTTP 503');
  });

  it('rejects URL when pre-flight guard fails (no fetch call)', async () => {
    (validateWebhookUrlAsync as any).mockResolvedValueOnce({ valid: false, error: 'private IP' });
    const result = await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, { attemptCount: 1 });
    expect(result.ok).toBe(false);
    expect(result.httpStatus).toBe(0);
    expect(result.errorMessage).toMatch(/private IP/);
    expect(undiciFetch).not.toHaveBeenCalled();
  });

  it('caps responseBody at 5000 chars', async () => {
    (undiciFetch as any).mockResolvedValue(mockResponse(200, 'x'.repeat(10000)));
    const result = await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, { attemptCount: 1 });
    expect(result.responseBody!.length).toBe(5000);
  });

  it('returns httpStatus=408 on AbortError (timeout)', async () => {
    const err: any = new Error('aborted');
    err.name = 'AbortError';
    (undiciFetch as any).mockRejectedValue(err);
    const result = await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, { attemptCount: 1 });
    expect(result.httpStatus).toBe(408);
    expect(result.errorMessage).toMatch(/timed out/i);
  });

  it('returns httpStatus=0 on generic network error', async () => {
    (undiciFetch as any).mockRejectedValue(new Error('ECONNREFUSED'));
    const result = await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, { attemptCount: 1 });
    expect(result.httpStatus).toBe(0);
    expect(result.errorMessage).toBe('The endpoint refused the connection.');
  });

  it('forwards extra headers but does not allow overwriting X-Sellf-Signature', async () => {
    (undiciFetch as any).mockResolvedValue(mockResponse(200, 'ok'));
    await WebhookDispatcher.dispatch(endpoint, 'test.event', payload, {
      attemptCount: 1,
      extraHeaders: { 'X-Custom': 'value', 'X-Sellf-Signature': 'forged' },
    });
    const [, init] = (undiciFetch as any).mock.calls[0];
    expect(init.headers['X-Custom']).toBe('value');
    expect(init.headers['X-Sellf-Signature']).not.toBe('forged');
    expect(init.headers['X-Sellf-Signature']).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
  });
});


it('keeps the delivery id in the signed body and header across attempts', async () => {
  vi.mocked(undiciFetch).mockImplementation(async () => mockResponse(200, 'ok') as never);
  const id = '5cb0a355-840e-4d73-8ab9-34137a763c39';
  const body = { ...payload, id };
  for (const attemptCount of [1, 2]) {
    await WebhookDispatcher.dispatch(endpoint, 'test.event', body, { attemptCount, deliveryId: id, client: { rpc: async () => ({ data: [endpoint], error: null }) } as never, extraHeaders: { 'x-sellf-delivery-id': 'custom' } });
    const init = vi.mocked(undiciFetch).mock.calls.at(-1)![1] as unknown as { headers: Record<string,string>; body: string };
    expect(init.headers['X-Sellf-Delivery-Id']).toBe(id);
    expect(init.headers['x-sellf-delivery-id']).toBeUndefined();
    expect(JSON.parse(init.body).id).toBe(id);
    expect(verifyWebhookSignature(endpoint.secret, init.body, init.headers['X-Sellf-Signature'])).toBe(true);
  }
});
