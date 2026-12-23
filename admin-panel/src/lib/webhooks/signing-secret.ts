/**
 * Outbound webhook signing secrets (`webhook_endpoints.secret`).
 *
 * Every secret is generated here and stored as `enc:v1:` + AES-256-GCM ciphertext
 * (APP_ENCRYPTION_KEY); the database has no default value. Secrets saved readable by
 * earlier versions or written later by SQL are converted in place at server start
 * (instrumentation.ts) and in every business-events cycle, and sign correctly until then.
 *
 * @see services/secret-encryption.ts
 * @see services/webhook-queue/dispatcher.ts
 */
import { randomBytes } from 'crypto';
import { encryptSecret, decryptSecret } from '@/lib/services/secret-encryption';
import type { EncryptedConfig } from '@/lib/services/secret-encryption';
import type { SupabaseClient } from '@supabase/supabase-js';
import { maskWebhookSecret } from './mask';

const ENCRYPTED_PREFIX = 'enc:v1:';

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString('hex')}`;
}

export async function encryptWebhookSecret(secret: string): Promise<string> {
  const { encryptedKey, iv, tag } = await encryptSecret(secret);
  const config: EncryptedConfig = {
    encrypted_key: encryptedKey, encryption_iv: iv, encryption_tag: tag,
  };
  return ENCRYPTED_PREFIX + JSON.stringify(config);
}

export async function decryptWebhookSecret(stored: string): Promise<string> {
  if (!stored.startsWith(ENCRYPTED_PREFIX)) return stored;
  return decryptSecret(JSON.parse(stored.slice(ENCRYPTED_PREFIX.length)) as EncryptedConfig);
}

/**
 * The secret as API reads return it: masked, never the full value. Signing reads the
 * stored value directly (dispatcher), so this only shapes responses. An unreadable
 * stored value yields '' (the panel then offers rotation).
 */
export async function maskedWebhookSecret(stored: string | null | undefined): Promise<string> {
  if (!stored) return '';
  try {
    return maskWebhookSecret(await decryptWebhookSecret(stored));
  } catch {
    return '';
  }
}

/**
 * Encrypts every secret still stored readable, keeping its value, so receivers keep
 * verifying with the secret they have. Each row is written only while unchanged since
 * the read and still readable, so a secret rotated meanwhile is never overwritten and parallel starts are
 * harmless. Returns the number of rows converted; never throws (a row that fails
 * stays as it is and is retried in the next cycle).
 */
export async function encryptStoredWebhookSecrets(client: Pick<SupabaseClient, 'from'>): Promise<number> {
  try {
    const { data, error } = await client.from('webhook_endpoints')
      .select('id, secret, updated_at').not('secret', 'like', `${ENCRYPTED_PREFIX}%`);
    if (error) throw new Error(error.message);
    let converted = 0;
    for (const row of (data ?? []) as Array<{ id: string; secret: string; updated_at: string }>) {
      const { data: updated, error: updateError } = await client.from('webhook_endpoints')
        .update({ secret: await encryptWebhookSecret(row.secret) })
        .eq('id', row.id).eq('updated_at', row.updated_at).not('secret', 'like', `${ENCRYPTED_PREFIX}%`)
        .select('id');
      if (updateError) throw new Error(updateError.message);
      converted += updated?.length ?? 0;
    }
    return converted;
  } catch (error) {
    console.error('[webhook-secrets] Stored signing secrets not encrypted:', error instanceof Error ? error.message : 'Unknown error');
    return 0;
  }
}
