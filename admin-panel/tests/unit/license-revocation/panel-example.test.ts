/** The verification example sellers copy from the panel, run as written on real tokens. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import { VERIFY_CODE, WEBHOOK_PAYLOAD_EXAMPLE } from '@/components/settings/license-verify-example';
import { generateSellerKeypair } from '@/lib/license-keys/keys';
import { signLicense } from '@/lib/license-keys/format';

const key = generateSellerKeypair();
const jwksUrl = 'https://shop.example/api/licenses/jwks?seller=seller-1';
const sha = (order: string) => createHash('sha256').update(order).digest('hex');
const token = (extra: Record<string, unknown> = {}) => signLicense({ v: 1, kid: key.kid, product: 'my-app-pro', email: 'buyer@example.com',
  order: randomUUID(), tier: null, iat: 1, exp: null, domain: 'buyer.example', ...extra }, key.privateKeyPem);
const expected = { product: 'my-app-pro', domain: 'app.buyer.example', jwksUrl };

let folder = '';
let verifyLicense: (token: string, pem: string, expected: object) => Promise<{ valid: boolean; reason?: string; claims?: unknown }>;
beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'license-example-'));
  writeFileSync(join(folder, 'example.mjs'), `${VERIFY_CODE}\nexport { verifyLicense };\n`);
  ({ verifyLicense } = await import(pathToFileURL(join(folder, 'example.mjs')).href));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

const revoked: string[] = [];
const issuer = () => vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
  const prefix = url.searchParams.get('prefix')!;
  expect(url.href).toBe(`https://shop.example/api/licenses/revoked?seller=seller-1&prefix=${prefix}`);
  return Response.json({ order_hashes: revoked.map(sha).filter(hash => hash.startsWith(prefix)) });
}));
const check = (license: string) => { issuer(); return verifyLicense(license, key.publicKeyPem, expected); };

describe('the panel example', () => {
  it('accepts a valid license with its fields', async () => {
    await expect(check(token())).resolves.toMatchObject({ valid: true, claims: { product: 'my-app-pro', domain: 'buyer.example' } });
  });
  it('refuses the token of another product of the same seller', async () => {
    await expect(check(token({ product: 'my-app-lite' }))).resolves.toEqual({ valid: false, reason: 'wrong_product' });
  });
  it('refuses a token bound to another domain', async () => {
    await expect(check(token({ domain: 'other.example' }))).resolves.toEqual({ valid: false, reason: 'wrong_domain' });
  });
  it('refuses a refunded license', async () => {
    const order = randomUUID(); revoked.push(order);
    await expect(check(token({ order }))).resolves.toEqual({ valid: false, reason: 'revoked' });
  });
  it('refuses an expired or altered token', async () => {
    await expect(check(token({ exp: 2 }))).resolves.toEqual({ valid: false, reason: 'expired' });
    await expect(check(`x${token()}`)).resolves.toEqual({ valid: false, reason: 'invalid_signature' });
  });
  it('shows the license entry the purchase webhook sends', () => {
    expect(Object.keys(JSON.parse(WEBHOOK_PAYLOAD_EXAMPLE).licenses[0]).sort()).toEqual(['expiresAt', 'jwksUrl', 'kid', 'productId', 'token']);
  });
  it('names the four checks in both languages', () => {
    for (const [messages, words] of [[en, ['signature', 'expir', 'domain', 'revoc']], [pl, ['podpis', 'ważno', 'domen', 'cofnię']]] as const) {
      const body = messages.settings.licenseKeys.modal.verifyBody.toLowerCase();
      for (const word of words) expect(body).toContain(word);
    }
  });
});
