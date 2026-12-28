import { createHash, createPrivateKey, createPublicKey, createSign, createVerify, generateKeyPairSync, type KeyObject } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import { decryptSecret, encryptSecret } from '@/lib/services/secret-encryption';

export type Custody = 'managed' | 'byok';

export interface SellerKeypair {
  publicKeyPem: string;
  privateKeyPem: string;
  kid: string;
}

/** The key being saved was revoked earlier; a revoked key never signs or verifies again. */
export class RevokedSigningKeyError extends Error {}

export function deriveKid(publicKeyPem: string): string {
  return createHash('sha256').update(publicKeyPem).digest('hex').slice(0, 16);
}

export function generateSellerKeypair(): SellerKeypair {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey, kid: deriveKid(publicKey) };
}

/**
 * Derives the SPKI public key from a seller-supplied signing key. Accepts only an unencrypted
 * EC P-256 PRIVATE key: `createPublicKey` alone would also accept a public key, which used to
 * let a public key be saved as the signing key and break every later license issuance (W363).
 */
export function publicFromPrivate(privateKeyPem: string): string {
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(privateKeyPem);
  } catch {
    throw new Error('license key must be an unencrypted PEM private key');
  }
  if (privateKey.type !== 'private') throw new Error('license key must be a private key');
  if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('license key must be an EC P-256 (prime256v1) key');
  }
  const publicKeyPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
  assertSigningPair(privateKeyPem, publicKeyPem);
  return publicKeyPem;
}

/** Trial ES256 signature: throws unless the private key signs data the public key verifies. */
function assertSigningPair(privateKeyPem: string, publicKeyPem: string): void {
  const probe = 'sellf-license-key-check';
  let ok = false;
  try {
    const sig = createSign('SHA256').update(probe).end().sign(privateKeyPem);
    ok = createVerify('SHA256').update(probe).end().verify(publicKeyPem, sig);
  } catch {
    ok = false;
  }
  if (!ok) throw new Error('license private key does not sign for its public key');
}

/**
 * Makes the given key the seller's signing key. The private key is encrypted first; then one
 * server-only database call retires the current active key and saves this one in a single
 * transaction, so a failed save leaves the current key signing. The pair is trial-signed
 * before anything is saved. Saving a key the seller already has makes it active again.
 */
export async function storeSellerKey(
  admin: SupabaseClient,
  input: { sellerId: string; publicKeyPem: string; privateKeyPem: string; custody: Custody },
): Promise<{ kid: string }> {
  // A pair that cannot sign must never replace the working key.
  assertSigningPair(input.privateKeyPem, input.publicKeyPem);
  const kid = deriveKid(input.publicKeyPem);
  const enc = await encryptSecret(input.privateKeyPem);
  const { error } = await admin.rpc('replace_seller_license_key', {
    p_seller_id: input.sellerId,
    p_kid: kid,
    p_public_key: input.publicKeyPem,
    p_encrypted_key: enc.encryptedKey,
    p_encryption_iv: enc.iv,
    p_encryption_tag: enc.tag,
    p_custody: input.custody,
  });
  if (error?.code === 'PT410') throw new RevokedSigningKeyError(error.message);
  if (error) throw new Error(`storeSellerKey: ${error.message}`);
  return { kid };
}

export async function importSellerKey(
  admin: SupabaseClient,
  input: { sellerId: string; privateKeyPem: string },
): Promise<{ kid: string }> {
  const publicKeyPem = publicFromPrivate(input.privateKeyPem);
  return storeSellerKey(admin, { sellerId: input.sellerId, publicKeyPem, privateKeyPem: input.privateKeyPem, custody: 'byok' });
}

/**
 * Public key info only — no decryption. Use for read-only "show my public key"
 * paths so the private key is never brought into memory unnecessarily.
 */
export async function loadActivePublicKeyInfo(
  admin: SupabaseClient,
  sellerId: string,
): Promise<{ kid: string; publicKeyPem: string } | null> {
  const { data } = await admin
    .from('seller_license_keys')
    .select('kid, public_key')
    .eq('seller_id', sellerId)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const row = data as { kid: string; public_key: string };
  return { kid: row.kid, publicKeyPem: row.public_key };
}

export async function loadActiveSellerKey(
  admin: SupabaseClient,
  sellerId: string,
): Promise<{ kid: string; publicKeyPem: string; privateKeyPem: string } | null> {
  const { data } = await admin
    .from('seller_license_keys')
    .select('kid, public_key, encrypted_key, encryption_iv, encryption_tag')
    .eq('seller_id', sellerId)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const row = data as {
    kid: string;
    public_key: string;
    encrypted_key: string;
    encryption_iv: string;
    encryption_tag: string;
  };
  const privateKeyPem = await decryptSecret({
    encrypted_key: row.encrypted_key,
    encryption_iv: row.encryption_iv,
    encryption_tag: row.encryption_tag,
  });
  return { kid: row.kid, publicKeyPem: row.public_key, privateKeyPem };
}
