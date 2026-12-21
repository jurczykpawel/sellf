/** Checkout endpoints hand the validated payload to the database without ever failing the checkout. */
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => ({ get: vi.fn().mockResolvedValue(null) }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/integrations/public-config', () => ({ getPublicIntegrationsConfig: config.get }));
import { storeCheckoutAttribution, recordFreeAttribution, attributionRequestContext, freeAttributionRef, claimFreeAttribution } from '@/lib/attribution/store';

function fakeDb(error: unknown = null) {
  const rpc = vi.fn().mockResolvedValue({ error });
  return { rpc } as unknown as Parameters<typeof storeCheckoutAttribution>[0] & { rpc: typeof rpc };
}
const ctx = { userAgent: 'Mozilla/5.0 (iPhone) Mobile', country: 'PL' };
const raw = { v: 1, consent: 'none', mode: 'url', last: { source: 'Listmonk', medium: 'email', campaign: 'mail-05' } };

describe('storeCheckoutAttribution', () => {
  it('stores the normalized payload under every checkout reference', async () => {
    const db = fakeDb();
    await storeCheckoutAttribution(db, ['cs_test_1', 'f0f0f0f0-0000-4000-a000-000000000001', null, undefined], raw, ctx);
    expect(db.rpc).toHaveBeenCalledTimes(2);
    expect(db.rpc).toHaveBeenCalledWith('store_checkout_attribution', expect.objectContaining({
      p_ref: 'cs_test_1',
      p_payload: expect.objectContaining({ last: expect.objectContaining({ source: 'listmonk', campaign: 'mail-05' }), device_class: 'mobile', country: 'PL' }),
    }));
  });

  it('swallows database errors so a payment is never blocked by attribution', async () => {
    const db = fakeDb({ message: 'boom' });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(storeCheckoutAttribution(db, ['cs_test_2'], raw, ctx)).resolves.toBeUndefined();
    await expect(recordFreeAttribution(db, 'p', 'u', raw, ctx)).resolves.toBeUndefined();
    err.mockRestore();
  });

  it('reads device and country from the request, preferring the CDN country header', async () => {
    const headers = new Headers({ 'user-agent': 'UA', 'cf-ipcountry': 'de', 'x-vercel-ip-country': 'FR' });
    expect(await attributionRequestContext(headers)).toEqual({ userAgent: 'UA', country: 'de', trustedConsent: null });
    expect(await attributionRequestContext(new Headers({ 'x-vercel-ip-country': 'FR' }))).toEqual({ userAgent: null, country: 'FR', trustedConsent: null });
  });

  it('trusts the Sellf banner cookie of the request; external mode without a readable cookie trusts nothing', async () => {
    const cookie = `sellf_consent_v3=${encodeURIComponent(JSON.stringify({ categories: ['necessary', 'marketing'] }))}`;
    expect((await attributionRequestContext(new Headers({ cookie }))).trustedConsent).toBe('marketing');
    config.get.mockResolvedValueOnce({ consent_provider: 'external', external_consent: { adapter: 'tcf', snippet: [] } });
    expect((await attributionRequestContext(new Headers({ cookie }))).trustedConsent).toBeNull();
    config.get.mockRejectedValueOnce(new Error('down'));
    expect((await attributionRequestContext(new Headers({ cookie }))).trustedConsent).toBe('marketing');
  });

  it('links a guest free signup (magic link) to the later grant without storing the email', async () => {
    vi.stubEnv('APP_ENCRYPTION_KEY', 'a'.repeat(64));
    const ref = freeAttributionRef('free-guide', ' Buyer@Example.com ');
    expect(ref).toBe(freeAttributionRef('free-guide', 'buyer@example.com'));
    expect(ref).toMatch(/^free:free-guide:[0-9a-f]{64}$/);
    expect(ref).not.toContain('buyer');
    // Keyed with a server secret: a dictionary of plain SHA-256 e-mail hashes cannot reverse it.
    expect(ref).not.toContain(createHash('sha256').update('buyer@example.com').digest('hex'));
    vi.stubEnv('APP_ENCRYPTION_KEY', 'b'.repeat(64));
    expect(freeAttributionRef('free-guide', 'buyer@example.com')).not.toBe(ref);
    vi.stubEnv('APP_ENCRYPTION_KEY', 'a'.repeat(64));
    const db = fakeDb();
    await claimFreeAttribution(db, 'product-1', 'user-1', 'free-guide', 'buyer@example.com');
    expect(db.rpc).toHaveBeenCalledWith('record_free_attribution_from_ref', { p_product: 'product-1', p_user: 'user-1', p_ref: ref });
    vi.unstubAllEnvs();
  });

  it('refuses to build the free-signup reference without the server secret (no fallback)', async () => {
    vi.stubEnv('APP_ENCRYPTION_KEY', '');
    expect(() => freeAttributionRef('free-guide', 'buyer@example.com')).toThrow(/APP_ENCRYPTION_KEY/);
    const db = fakeDb();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(claimFreeAttribution(db, 'p', 'u', 'free-guide', 'buyer@example.com')).resolves.toBeUndefined();
    expect(db.rpc).not.toHaveBeenCalled();
    err.mockRestore();
    vi.unstubAllEnvs();
  });
});
