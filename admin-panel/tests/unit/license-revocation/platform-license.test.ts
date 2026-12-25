/** The shop's own license follows the issuer's revocation list, looked up in the background. */
import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';
import { generateSellerKeypair } from '@/lib/license-keys/keys';
import { signLicense } from '@/lib/license-keys/format';
import { getEnvLicenseStatus } from '@/lib/license/env-status';
import { resolveCurrentTier } from '@/lib/license/resolve';
import { getPublicLicenseTier, refreshPublicLicenseSnapshot, stopPublicLicenseRefresh } from '@/lib/license/public-snapshot';
import { saveIntegrationsConfig } from '@/lib/integrations/save-config';

const mocks = vi.hoisted(() => ({ token: null as string | null, rpc: vi.fn(), release: { keys: [] as Array<{ kid: string; alg: string; pem: string }> } }));
vi.mock('@/lib/license/platform-jwks.json', () => ({ default: mocks.release }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => {
  const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: { sellf_license: mocks.token }, error: null }) };
  return { createAdminClient: () => ({ from: () => chain }), createPlatformClient: () => ({ rpc: mocks.rpc }) };
});

const key = generateSellerKeypair();
const keys = [{ kid: key.kid, alg: 'ES256', pem: key.publicKeyPem }];
mocks.release.keys = keys;
const sha = (order: string) => createHash('sha256').update(order).digest('hex');
const token = (order: string, extra: Record<string, unknown> = {}) => signLicense({
  v: 1, kid: key.kid, product: 'sellf-pro', email: 'owner@example.com', order, tier: 'pro',
  iat: 1, exp: null, domain: 'example.com', ...extra,
}, key.privateKeyPem);

/** The issuer: keys, and the revocation list in one of its moods. */
const issuer = { revoked: new Set<string>(), list: 'up' as 'up' | 'down' | 'error' | 'malformed' | 'hangs', asked: [] as URL[] };
async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.pathname.endsWith('/jwks')) return Response.json({ keys });
  issuer.asked.push(url);
  if (issuer.list === 'down') throw new Error('Offline');
  if (issuer.list === 'error') return new Response('no', { status: 500 });
  if (issuer.list === 'malformed') return Response.json({ revoked: true });
  if (issuer.list === 'hangs') return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('Timeout'))));
  const prefix = url.searchParams.get('prefix')!;
  return Response.json({ order_hashes: [...issuer.revoked].map(sha).filter(hash => hash.startsWith(prefix)) });
}

let start = Date.parse('2026-11-01T00:00:00Z');
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const HOUR = 60 * 60 * 1000;
let order: string;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Each test moves to a later day, so no earlier answer is still fresh.
  vi.setSystemTime(start += 24 * HOUR);
  order = randomUUID();
  Object.assign(issuer, { list: 'up', asked: [] }); issuer.revoked.clear();
  mocks.rpc.mockReset().mockResolvedValue({ data: { success: true, id: 1, updated_at: 't', changed_fields: [] }, error: null });
  vi.stubEnv('NODE_ENV', 'production'); vi.stubEnv('SITE_URL', 'https://example.com');
  vi.stubEnv('SELLF_LICENSE_KEY', '');
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  mocks.token = token(order);
});
afterEach(() => { stopPublicLicenseRefresh(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const tiers = async () => [getPublicLicenseTier(), await resolveCurrentTier()];

describe('a license the issuer still accepts', () => {
  it('keeps Pro while the issuer answers', async () => {
    await refreshPublicLicenseSnapshot();
    await expect(tiers()).resolves.toEqual(['pro', 'pro']);
  });

  it.each(['down', 'error', 'malformed'] as const)('keeps Pro when the list is %s', async (mood) => {
    issuer.list = mood;
    await refreshPublicLicenseSnapshot();
    await expect(tiers()).resolves.toEqual(['pro', 'pro']);
  });

  it('serves Pro right after a restart while the issuer does not answer', async () => {
    issuer.list = 'hangs';
    const refresh = refreshPublicLicenseSnapshot();
    await vi.waitFor(() => expect(issuer.asked).toHaveLength(1));
    await expect(tiers()).resolves.toEqual(['pro', 'pro']);
    await refresh;
  }, 15_000);

  it('answers tier questions without asking the issuer for the list', async () => {
    await resolveCurrentTier();
    await getEnvLicenseStatus(mocks.token!, 'example.com');
    expect(issuer.asked).toEqual([]);
  });
});

describe('a revoked license', () => {
  beforeEach(() => { issuer.revoked.add(order); });

  it('stops working after the background refresh, and the panel says it was revoked', async () => {
    await refreshPublicLicenseSnapshot();
    await expect(tiers()).resolves.toEqual(['free', 'free']);
    await expect(getEnvLicenseStatus(mocks.token!, 'example.com')).resolves.toMatchObject({ valid: false, reason: 'revoked', tier: null });
    expect(issuer.asked[0].href).toBe(`https://sellf.techskills.academy/api/licenses/revoked?seller=83789f79-bdd7-4918-af1f-e56325fa5070&prefix=${sha(order).slice(0, 4)}`);
  });

  it('is noticed within an hour of the refund, and works again within an hour of being restored', async () => {
    issuer.revoked.clear();
    await refreshPublicLicenseSnapshot();
    issuer.revoked.add(order);
    later(HOUR / 2); await refreshPublicLicenseSnapshot();
    expect(issuer.asked).toHaveLength(1);
    later(HOUR / 2); await refreshPublicLicenseSnapshot();
    await expect(tiers()).resolves.toEqual(['free', 'free']);
    issuer.revoked.clear();
    later(HOUR); await refreshPublicLicenseSnapshot();
    await expect(tiers()).resolves.toEqual(['pro', 'pro']);
  });

  it('stays revoked while the issuer does not answer', async () => {
    await refreshPublicLicenseSnapshot();
    issuer.list = 'down';
    later(HOUR); await refreshPublicLicenseSnapshot();
    await expect(tiers()).resolves.toEqual(['free', 'free']);
  });

  it('in the panel gives way to a valid SELLF_LICENSE_KEY', async () => {
    vi.stubEnv('SELLF_LICENSE_KEY', token(randomUUID()));
    await refreshPublicLicenseSnapshot();
    await expect(tiers()).resolves.toEqual(['pro', 'pro']);
  });

  it('is refused when saved, asking the issuer at once', async () => {
    const result = await saveIntegrationsConfig({ sellf_license: mocks.token! }, { userId: 'user-1' });
    expect(result).toMatchObject({ success: false, code: 'INVALID_INPUT', details: { sellf_license: ['This license has been revoked'] } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('is accepted again when saved after being restored', async () => {
    await refreshPublicLicenseSnapshot();
    issuer.revoked.clear();
    await expect(saveIntegrationsConfig({ sellf_license: mocks.token! }, { userId: 'user-1' })).resolves.toMatchObject({ success: true });
  });

  it('has its own text in both languages', () => {
    for (const messages of [en, pl]) {
      const texts = messages.settings.license as Record<string, string>;
      expect(texts.reasonRevoked).toBeTruthy();
      expect(texts.envInvalidRevoked).toBeTruthy();
    }
  });
});
