/**
 * A production build accepts only licenses signed by the publisher: keys come from the release
 * file and the publisher's address, never from the server environment.
 * @see src/lib/license/key-source.ts
 */
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signLicense } from '@/lib/license-keys/format';
import { generateSellerKeypair } from '@/lib/license-keys/keys';

const mocks = vi.hoisted(() => ({
  release: { keys: [] as Array<{ kid: string; alg: string; pem: string }> },
  token: null as string | null,
}));
vi.mock('@/lib/license/platform-jwks.json', () => ({ default: mocks.release }));
vi.mock('@/lib/supabase/admin', () => {
  const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: { sellf_license: mocks.token }, error: null }) };
  return { createAdminClient: () => ({ from: () => chain }) };
});

const jwk = (pair: ReturnType<typeof generateSellerKeypair>) => ({ kid: pair.kid, alg: 'ES256', pem: pair.publicKeyPem });
const publisher = generateSellerKeypair(), rotated = generateSellerKeypair(), own = generateSellerKeypair();
mocks.release.keys.push(jwk(publisher));

const PUBLISHER_HOST = 'sellf.techskills.academy';
const OWN_URL = 'https://keys.example.net/api/licenses/jwks';
const issuer = { up: false, keys: [] as unknown[], revoked: [] as string[], hosts: [] as string[] };

function token(pair = publisher, claims: Record<string, unknown> = {}): string {
  return signLicense({
    v: 1, kid: pair.kid, product: 'sellf-pro', email: 'owner@example.com', order: randomUUID(), tier: 'pro',
    iat: 1, exp: null, domain: 'example.com', ...claims,
  }, pair.privateKeyPem);
}

/** The publisher (up or down) and a server the shop's operator controls (always answering). */
async function fakeFetch(input: string | URL): Promise<Response> {
  const url = new URL(input);
  issuer.hosts.push(url.hostname);
  const publisherAsked = url.hostname === PUBLISHER_HOST;
  if (publisherAsked && !issuer.up) throw new Error('Offline');
  if (url.pathname.endsWith('/jwks')) return Response.json({ keys: publisherAsked ? issuer.keys : [jwk(own)] });
  return Response.json({ order_hashes: publisherAsked ? issuer.revoked : [] });
}

/** Fresh modules, so no key or verdict cached by an earlier test counts. */
async function tiers(): Promise<[string, string]> {
  vi.resetModules();
  const { resolveCurrentTier } = await import('@/lib/license/resolve');
  const snapshot = await import('@/lib/license/public-snapshot');
  await snapshot.refreshPublicLicenseSnapshot();
  const result: [string, string] = [await resolveCurrentTier(), snapshot.getPublicLicenseTier()];
  snapshot.stopPublicLicenseRefresh();
  return result;
}

beforeEach(() => {
  Object.assign(issuer, { up: false, keys: [], revoked: [], hosts: [] });
  vi.stubEnv('NODE_ENV', 'production'); vi.stubEnv('SITE_URL', 'https://example.com');
  vi.stubEnv('SELLF_LICENSE_KEY', '');
  for (const name of ['SELLF_PLATFORM_JWKS_URL', 'SELLF_JWKS_FALLBACK', 'SELLF_LICENSE_PRODUCTS']) vi.stubEnv(name, undefined);
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const overrides = {
  SELLF_PLATFORM_JWKS_URL: OWN_URL,
  SELLF_JWKS_FALLBACK: JSON.stringify({ keys: [jwk(own)] }),
  SELLF_LICENSE_PRODUCTS: 'own-product',
};

describe('environment variables in a production build', () => {
  it.each([
    ...Object.entries(overrides).map(([name, value]) => [name, { [name]: value }] as const),
    ['all three', overrides] as const,
  ])('a license signed with an own key stays free with %s', async (_name, env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    for (const product of ['sellf-business', 'own-product']) {
      mocks.token = token(own, { product, tier: 'business' });
      vi.stubEnv('SELLF_LICENSE_KEY', mocks.token);
      await expect(tiers()).resolves.toEqual(['free', 'free']);
    }
    expect(issuer.hosts.filter(host => host !== PUBLISHER_HOST)).toEqual([]);
  });

  it('cannot turn another product sold by the publisher into a Sellf tier', async () => {
    vi.stubEnv('SELLF_LICENSE_PRODUCTS', 'another-product');
    mocks.token = token(publisher, { product: 'another-product', tier: 'business' });
    await expect(tiers()).resolves.toEqual(['free', 'free']);
  });
});

describe('the publisher keys', () => {
  it('keep Pro in the panel and on the storefront while the publisher does not answer', async () => {
    mocks.token = token();
    await expect(tiers()).resolves.toEqual(['pro', 'pro']);
  });

  it('keep Pro after the publisher adds a new key, for old and new licenses', async () => {
    Object.assign(issuer, { up: true, keys: [jwk(rotated)] });
    for (const pair of [publisher, rotated]) {
      mocks.token = token(pair);
      await expect(tiers()).resolves.toEqual(['pro', 'pro']);
    }
  });

  it('do not revive a revoked license', async () => {
    const order = randomUUID();
    Object.assign(issuer, { up: true, keys: [jwk(publisher)], revoked: [createHash('sha256').update(order).digest('hex')] });
    mocks.token = token(publisher, { order });
    await expect(tiers()).resolves.toEqual(['free', 'free']);
  });
});

describe('outside production', () => {
  it('the variables still choose the keys', async () => {
    vi.stubEnv('NODE_ENV', 'test'); vi.stubEnv('E2E_MODE', ''); vi.stubEnv('DEMO_MODE', '');
    for (const [name, value] of Object.entries(overrides)) vi.stubEnv(name, value);
    mocks.token = token(own, { product: 'own-product' });
    await expect(tiers()).resolves.toEqual(['pro', 'pro']);
  });
});

describe('the publisher stand-in for production test servers', () => {
  it('answers with the test key and an empty revocation list', async () => {
    vi.stubEnv('TEST_LICENSE_ISSUER_JWKS', JSON.stringify({ keys: [jwk(own)] }));
    await import('../../helpers/license-issuer-mock.mjs');
    mocks.token = token(own, { tier: 'business', product: 'sellf-business' });
    await expect(tiers()).resolves.toEqual(['business', 'business']);
    expect(issuer.hosts).toEqual([]);
  });
});
