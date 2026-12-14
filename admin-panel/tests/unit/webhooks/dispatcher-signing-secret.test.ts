/**
 * A receiver sees the same signature whether Sellf stores the endpoint secret
 * readable (earlier versions) or encrypted: the stored form never reaches the HMAC.
 *
 * @see src/lib/services/webhook-queue/dispatcher.ts
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const sent: Array<Record<string, string>> = [];
vi.mock('undici', () => ({
  fetch: vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
    sent.push(init.headers);
    return { ok: true, status: 200, text: async () => 'ok' };
  }),
}));
vi.mock('@/lib/security/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/security/safe-fetch')>()),
  getSsrfSafeAgent: vi.fn(() => undefined),
}));
vi.mock('@/lib/validations/webhook', () => ({ validateWebhookUrlAsync: vi.fn(async () => ({ valid: true })) }));

import { WebhookDispatcher } from '@/lib/services/webhook-queue/dispatcher';
import { signWebhookPayload } from '@/lib/services/webhook-queue/signature';
import { encryptWebhookSecret } from '@/lib/webhooks/signing-secret';

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); sent.length = 0; });

describe('outbound signature and secret storage', () => {
  const secret = `whsec_${'7e'.repeat(32)}`;
  const payload = { id: 'd1', event: 'purchase.completed', data: { amount: 4900 } };

  it('signs identically with a readable and an encrypted stored secret', async () => {
    vi.stubEnv('APP_ENCRYPTION_KEY', Buffer.alloc(32, 9).toString('base64'));
    vi.useFakeTimers({ now: new Date('2026-12-14T10:00:00Z'), toFake: ['Date'] });
    const url = 'https://receiver.example/hook';
    await WebhookDispatcher.dispatch({ id: 'e1', url, secret }, 'purchase.completed', payload, { attemptCount: 1 });
    await WebhookDispatcher.dispatch({ id: 'e1', url, secret: await encryptWebhookSecret(secret) }, 'purchase.completed', payload, { attemptCount: 1 });

    expect(sent).toHaveLength(2);
    const expected = signWebhookPayload(secret, JSON.stringify(payload), Math.floor(Date.parse('2026-12-14T10:00:00Z') / 1000));
    expect(sent[0]['X-Sellf-Signature']).toBe(expected);
    expect(sent[1]['X-Sellf-Signature']).toBe(expected);
  });

  it('sends nothing when the encrypted secret cannot be read with the configured key', async () => {
    vi.stubEnv('APP_ENCRYPTION_KEY', Buffer.alloc(32, 9).toString('base64'));
    const stored = await encryptWebhookSecret(secret);
    vi.stubEnv('APP_ENCRYPTION_KEY', Buffer.alloc(32, 8).toString('base64'));
    const result = await WebhookDispatcher.dispatch({ id: 'e1', url: 'https://receiver.example/hook', secret: stored }, 'purchase.completed', payload, { attemptCount: 1 });
    expect(result).toMatchObject({ ok: false, errorMessage: 'Signing secret decryption failed' });
    expect(sent).toHaveLength(0);
  });
});
