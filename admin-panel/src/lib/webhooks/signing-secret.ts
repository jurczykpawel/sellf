/**
 * Storage format for rotated outbound webhook secrets.
 * @see services/secret-encryption.ts
 */
import { encryptSecret, decryptSecret } from '@/lib/services/secret-encryption';
import type { EncryptedConfig } from '@/lib/services/secret-encryption';
import { maskWebhookSecret } from './mask';

const ENCRYPTED_PREFIX = 'enc:v1:';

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
