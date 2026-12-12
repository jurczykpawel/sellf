import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/services/secret-encryption', () => ({
  encryptSecret: vi.fn(),
  decryptSecret: vi.fn(),
}));

import { encryptSecret, decryptSecret } from '@/lib/services/secret-encryption';
import {
  generateSellerKeypair,
  deriveKid,
  publicFromPrivate,
  storeSellerKey,
  importSellerKey,
  loadActiveSellerKey,
  loadActivePublicKeyInfo,
} from '@/lib/license-keys/keys';

const SELLER = '33333333-3333-3333-3333-333333333333';

function adminMock(opts: { row?: Record<string, unknown> | null; rpc?: ReturnType<typeof vi.fn> }) {
  const rpc = opts.rpc ?? vi.fn().mockResolvedValue({ data: null, error: null });
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: () => Promise.resolve({ data: opts.row ?? null, error: null }),
  };
  return { from: vi.fn(() => chain), rpc };
}

beforeEach(() => {
  vi.mocked(encryptSecret).mockReset();
  vi.mocked(encryptSecret).mockResolvedValue({ encryptedKey: 'ENC', iv: 'IV', tag: 'TAG' });
  vi.mocked(decryptSecret).mockReset();
});

describe('license key management', () => {
  it('rejects a non-P-256 key (BYOK must be EC P-256 to match the advertised alg)', async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1', publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const { publicFromPrivate: pfp } = await import('@/lib/license-keys/keys');
    expect(() => pfp(rsa.privateKey)).toThrow();
    expect(() => pfp(p384.privateKey)).toThrow();
    await expect(importSellerKey(adminMock({}) as never, { sellerId: SELLER, privateKeyPem: rsa.privateKey })).rejects.toThrow();
  });

  it('rejects a PUBLIC key pasted as the private key, before anything is saved (W363)', async () => {
    const k = generateSellerKeypair();
    expect(() => publicFromPrivate(k.publicKeyPem)).toThrow(/private/i);
    const admin = adminMock({});
    await expect(importSellerKey(admin as never, { sellerId: SELLER, privateKeyPem: k.publicKeyPem })).rejects.toThrow();
    expect(vi.mocked(encryptSecret)).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('rejects a damaged PEM, a certificate-like block and a passphrase-protected key (W363)', async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const k = generateSellerKeypair();
    const lines = k.privateKeyPem.trim().split('\n');
    const damaged = [lines[0], lines[1].slice(0, 20), lines[lines.length - 1]].join('\n');
    const encrypted = generateKeyPairSync('ec', { namedCurve: 'P-256', publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'x' } }).privateKey;
    for (const bad of [damaged, 'not-a-key', '', encrypted, k.publicKeyPem.replace(/PUBLIC KEY/g, 'PRIVATE KEY')]) {
      expect(() => publicFromPrivate(bad)).toThrow();
    }
  });

  it('accepts a SEC1 (BEGIN EC PRIVATE KEY) P-256 key and derives the same public key', async () => {
    const { createPrivateKey } = await import('node:crypto');
    const k = generateSellerKeypair();
    const sec1 = createPrivateKey(k.privateKeyPem).export({ type: 'sec1', format: 'pem' }).toString();
    expect(publicFromPrivate(sec1).trim()).toBe(k.publicKeyPem.trim());
  });

  it('storeSellerKey refuses a pair whose private key does not sign for the public key, leaving the active key untouched (W363)', async () => {
    const a = generateSellerKeypair();
    const b = generateSellerKeypair();
    const admin = adminMock({});
    await expect(storeSellerKey(admin as never, { sellerId: SELLER, publicKeyPem: a.publicKeyPem, privateKeyPem: b.privateKeyPem, custody: 'byok' })).rejects.toThrow();
    await expect(storeSellerKey(admin as never, { sellerId: SELLER, publicKeyPem: a.publicKeyPem, privateKeyPem: a.publicKeyPem, custody: 'byok' })).rejects.toThrow();
    expect(vi.mocked(encryptSecret)).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('an imported private key signs licenses that verify with the stored public key', async () => {
    const { signLicense, verifyLicense } = await import('@/lib/license-keys/format');
    const k = generateSellerKeypair();
    const admin = adminMock({});
    await importSellerKey(admin as never, { sellerId: SELLER, privateKeyPem: k.privateKeyPem });
    const stored = (admin.rpc.mock.calls[0] as unknown as [string, { p_public_key: string }])[1].p_public_key;
    const token = signLicense({ v: 1, kid: k.kid, product: 'p', email: 'a@b.c', order: 'o', tier: 'pro', iat: 1, exp: null } as never, k.privateKeyPem);
    expect(verifyLicense(token, stored, { now: new Date(2000) })).toMatchObject({ valid: true });
  });

  it('generates an EC P-256 keypair with a deterministic kid', () => {
    const k = generateSellerKeypair();
    expect(k.publicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(k.privateKeyPem).toContain('BEGIN PRIVATE KEY');
    expect(k.kid).toMatch(/^[0-9a-f]{16}$/);
    expect(k.kid).toBe(deriveKid(k.publicKeyPem));
  });

  it('derives the matching public key from a private key', () => {
    const k = generateSellerKeypair();
    expect(publicFromPrivate(k.privateKeyPem).trim()).toBe(k.publicKeyPem.trim());
  });

  it('storeSellerKey encrypts the private key, then replaces the active key in one database call', async () => {
    const k = generateSellerKeypair();
    const order: string[] = [];
    vi.mocked(encryptSecret).mockImplementation(async () => { order.push('encrypt'); return { encryptedKey: 'ENC', iv: 'IV', tag: 'TAG' }; });
    const rpc = vi.fn(async () => { order.push('rpc'); return { data: k.kid, error: null }; });
    const admin = adminMock({ rpc });
    const res = await storeSellerKey(admin as never, { sellerId: SELLER, publicKeyPem: k.publicKeyPem, privateKeyPem: k.privateKeyPem, custody: 'managed' });
    expect(vi.mocked(encryptSecret)).toHaveBeenCalledWith(k.privateKeyPem);
    expect(order).toEqual(['encrypt', 'rpc']);
    expect(rpc).toHaveBeenCalledWith('replace_seller_license_key', {
      p_seller_id: SELLER, p_kid: k.kid, p_public_key: k.publicKeyPem,
      p_encrypted_key: 'ENC', p_encryption_iv: 'IV', p_encryption_tag: 'TAG', p_custody: 'managed',
    });
    expect(admin.from).not.toHaveBeenCalled();
    expect(res.kid).toBe(k.kid);
  });

  it('storeSellerKey does not touch the database when encryption fails', async () => {
    const k = generateSellerKeypair();
    vi.mocked(encryptSecret).mockRejectedValue(new Error('no encryption key'));
    const admin = adminMock({});
    await expect(storeSellerKey(admin as never, { sellerId: SELLER, publicKeyPem: k.publicKeyPem, privateKeyPem: k.privateKeyPem, custody: 'managed' })).rejects.toThrow();
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalled();
  });

  it('storeSellerKey reports a failed save', async () => {
    const k = generateSellerKeypair();
    const admin = adminMock({ rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'write failed' } }) });
    await expect(storeSellerKey(admin as never, { sellerId: SELLER, publicKeyPem: k.publicKeyPem, privateKeyPem: k.privateKeyPem, custody: 'byok' })).rejects.toThrow(/write failed/);
  });

  it('importSellerKey derives the public key and stores as byok', async () => {
    const k = generateSellerKeypair();
    const admin = adminMock({});
    await importSellerKey(admin as never, { sellerId: SELLER, privateKeyPem: k.privateKeyPem });
    expect(admin.rpc).toHaveBeenCalledWith('replace_seller_license_key', expect.objectContaining({
      p_public_key: expect.stringContaining('BEGIN PUBLIC KEY'), p_kid: k.kid, p_custody: 'byok',
    }));
  });

  it('loadActiveSellerKey decrypts and returns pems + kid', async () => {
    const k = generateSellerKeypair();
    vi.mocked(decryptSecret).mockResolvedValue(k.privateKeyPem);
    const admin = adminMock({ row: { kid: k.kid, public_key: k.publicKeyPem, encrypted_key: 'ENC', encryption_iv: 'IV', encryption_tag: 'TAG' } });
    const res = await loadActiveSellerKey(admin as never, SELLER);
    expect(res).toEqual({ kid: k.kid, publicKeyPem: k.publicKeyPem, privateKeyPem: k.privateKeyPem });
    expect(vi.mocked(decryptSecret)).toHaveBeenCalledWith({ encrypted_key: 'ENC', encryption_iv: 'IV', encryption_tag: 'TAG' });
  });

  it('loadActiveSellerKey returns null when the seller has no key', async () => {
    const admin = adminMock({ row: null });
    expect(await loadActiveSellerKey(admin as never, SELLER)).toBeNull();
  });

  it('loadActivePublicKeyInfo returns public material WITHOUT decrypting the private key', async () => {
    const k = generateSellerKeypair();
    const admin = adminMock({ row: { kid: k.kid, public_key: k.publicKeyPem } });
    const res = await loadActivePublicKeyInfo(admin as never, SELLER);
    expect(res).toEqual({ kid: k.kid, publicKeyPem: k.publicKeyPem });
    expect(vi.mocked(decryptSecret)).not.toHaveBeenCalled();
  });

  it('loadActivePublicKeyInfo returns null when the seller has no key', async () => {
    expect(await loadActivePublicKeyInfo(adminMock({ row: null }) as never, SELLER)).toBeNull();
  });
});
