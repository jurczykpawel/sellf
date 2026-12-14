/**
 * Outbound webhook signing secrets are stored only in encrypted form: the database
 * never generates a readable default, and the pass run at start and in every
 * business-events cycle converts readable secrets without changing their value.
 *
 * @see src/lib/webhooks/signing-secret.ts
 * @see src/instrumentation.ts
 * @see src/lib/services/business-events.ts
 */
import { randomUUID } from 'crypto';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { decryptWebhookSecret, encryptStoredWebhookSecrets } from '@/lib/webhooks/signing-secret';
import { runBusinessEvents } from '@/lib/services/business-events';

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const run = randomUUID();
const created: string[] = [];

async function insertEndpoint(secret: string): Promise<string> {
  const { data, error } = await db.from('webhook_endpoints')
    .insert({ url: `https://receiver.example/w413-${run}-${created.length}`, events: ['test.event'], is_active: false, secret })
    .select('id').single();
  expect(error).toBeNull();
  created.push(data!.id);
  return data!.id;
}

async function storedSecret(id: string): Promise<string> {
  const { data, error } = await db.from('webhook_endpoints').select('secret').eq('id', id).single();
  expect(error).toBeNull();
  return data!.secret;
}

afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  if (created.length) await db.from('webhook_endpoints').delete().in('id', created);
});

describe('webhook signing secret storage', () => {
  it('has no database-generated secret: an endpoint without one is refused', async () => {
    const { error } = await db.from('webhook_endpoints')
      .insert({ url: `https://receiver.example/w413-${run}-default`, events: ['test.event'], is_active: false })
      .select('id').single();
    expect(error?.code).toBe('23502');
  });

  it('encrypts secrets saved by earlier versions in place, keeping their value, once', async () => {
    const legacy = [`whsec_${'1a'.repeat(16)}`, `whsec_${'2b'.repeat(16)}`];
    const ids = [await insertEndpoint(legacy[0]), await insertEndpoint(legacy[1])];

    expect(await encryptStoredWebhookSecrets(db)).toBeGreaterThanOrEqual(2);
    for (const [index, id] of ids.entries()) {
      const stored = await storedSecret(id);
      expect(stored.startsWith('enc:v1:')).toBe(true);
      expect(stored).not.toContain(legacy[index]);
      expect(await decryptWebhookSecret(stored)).toBe(legacy[index]);
    }
    const { count, error } = await db.from('webhook_endpoints')
      .select('id', { count: 'exact', head: true }).in('id', ids).not('secret', 'like', 'enc:v1:%');
    expect(error).toBeNull();
    expect(count).toBe(0);

    const afterFirst = await Promise.all(ids.map(storedSecret));
    expect(await encryptStoredWebhookSecrets(db)).toBe(0);
    expect(await Promise.all(ids.map(storedSecret))).toEqual(afterFirst);
  });

  it('leaves a readable secret unchanged when encryption is not configured', async () => {
    const legacy = `whsec_${'3c'.repeat(16)}`;
    const id = await insertEndpoint(legacy);
    vi.stubEnv('APP_ENCRYPTION_KEY', '');
    vi.stubEnv('STRIPE_ENCRYPTION_KEY', '');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(await encryptStoredWebhookSecrets(db)).toBe(0);
    expect(await storedSecret(id)).toBe(legacy);
    expect(errors.mock.calls.flat().join(' ')).toContain('APP_ENCRYPTION_KEY');
    errors.mockRestore();

    vi.unstubAllEnvs();
    expect(await encryptStoredWebhookSecrets(db)).toBeGreaterThanOrEqual(1);
    expect(await decryptWebhookSecret(await storedSecret(id))).toBe(legacy);
  });

  it('encrypts a readable secret written after start in the next business-events cycle', async () => {
    const readable = `whsec_${'4d'.repeat(16)}`;
    const id = await insertEndpoint(readable);
    await runBusinessEvents(db);
    const stored = await storedSecret(id);
    expect(stored.startsWith('enc:v1:')).toBe(true);
    expect(await decryptWebhookSecret(stored)).toBe(readable);
  });
});
