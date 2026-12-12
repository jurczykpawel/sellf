/** @see src/lib/webhooks/signing-secret.ts */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptWebhookSecret, decryptWebhookSecret, maskedWebhookSecret } from '@/lib/webhooks/signing-secret';

afterEach(() => vi.unstubAllEnvs());
describe('webhook signing secret storage', () => {
  it('round trips using the application encryption key', async () => {
    vi.stubEnv('APP_ENCRYPTION_KEY', Buffer.alloc(32, 5).toString('base64'));
    const secret = 'whsec_new';
    const stored = await encryptWebhookSecret(secret);
    expect(stored).not.toContain(secret);
    expect(await decryptWebhookSecret(stored)).toBe(secret);
    expect(await decryptWebhookSecret('whsec_legacy')).toBe('whsec_legacy');
  });
  it('rejects an unreadable encrypted value', async () => {
    await expect(decryptWebhookSecret('enc:v1:invalid')).rejects.toThrow();
  });
});

describe('maskedWebhookSecret', () => {
  it('masks a plain stored secret', async () => {
    expect(await maskedWebhookSecret(`whsec_${'9'.repeat(28)}0179`)).toBe('whsec_…0179');
  });
  it('masks the decrypted value of a rotated secret', async () => {
    vi.stubEnv('APP_ENCRYPTION_KEY', Buffer.alloc(32, 5).toString('base64'));
    const stored = await encryptWebhookSecret(`whsec_${'ab'.repeat(30)}c1d2`);
    expect(await maskedWebhookSecret(stored)).toBe('whsec_…c1d2');
  });
  it('returns an empty string when the stored secret cannot be read', async () => {
    expect(await maskedWebhookSecret('enc:v1:invalid')).toBe('');
    expect(await maskedWebhookSecret(null)).toBe('');
  });
});
