/** @see src/lib/webhooks/signing-secret.ts */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  encryptWebhookSecret, decryptWebhookSecret, maskedWebhookSecret, generateWebhookSecret, encryptStoredWebhookSecrets,
} from '@/lib/webhooks/signing-secret';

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

describe('generateWebhookSecret', () => {
  it('creates a distinct whsec_ secret with 256 random bits each time', () => {
    const first = generateWebhookSecret();
    expect(first).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(generateWebhookSecret()).not.toBe(first);
  });
});

describe('encryptStoredWebhookSecrets', () => {
  it('writes only a row unchanged since the read and still readable, without the secret in the filter', async () => {
    vi.stubEnv('APP_ENCRYPTION_KEY', Buffer.alloc(32, 5).toString('base64'));
    const updates: Array<{ values: Record<string, string>; filters: Array<[string, string]> }> = [];
    const client = {
      from: () => ({
        select: () => ({ not: async () => ({ data: [{ id: 'e1', secret: 'whsec_old', updated_at: 't1' }], error: null }) }),
        update: (values: Record<string, string>) => {
          const entry = { values, filters: [] as Array<[string, string]> };
          updates.push(entry);
          const chain = {
            eq: (column: string, value: string) => { entry.filters.push([column, value]); return chain; },
            not: (column: string, operator: string, value: string) => { entry.filters.push([`${column} not ${operator}`, value]); return chain; },
            select: async () => ({ data: [], error: null }),
          };
          return chain;
        },
      }),
    };
    expect(await encryptStoredWebhookSecrets(client as never)).toBe(0);
    expect(updates).toHaveLength(1);
    expect(updates[0].filters).toEqual([['id', 'e1'], ['updated_at', 't1'], ['secret not like', 'enc:v1:%']]);
    expect(await decryptWebhookSecret(updates[0].values.secret)).toBe('whsec_old');
  });
});
