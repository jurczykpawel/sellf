import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildEmbedCorsHeaders,
  isAllowedEmbedOrigin,
  loadAllowedOriginsForProduct,
  parseEmbedCheckoutBody,
  parseEmbedFreeAccessBody,
  sanitizeAllowedEmbedOrigins,
} from '@/lib/embed/checkout-embed';
import type { createAdminClient } from '@/lib/supabase/admin';

describe('checkout embed security helpers', () => {
  it.each([' B2B30 ', '\tb2b30\r\n', '\u00a0B2B30\u00a0'])('normalizes pasted coupon codes: %j', couponCode => {
    expect(parseEmbedCheckoutBody({ productSlug: 'kurs-ai', couponCode })).toEqual({
      ok: true, value: { locale: 'auto', productSlug: 'kurs-ai', couponCode: 'B2B30' },
    });
  });

  it('rejects an over-long email without scanning it', () => {
    const email = `a@${'.'.repeat(60_000)}@`;
    const started = performance.now();
    expect(parseEmbedCheckoutBody({ productSlug: 'kurs-ai', email }).ok).toBe(false);
    expect(parseEmbedFreeAccessBody({ productSlug: 'kurs-ai', email }).ok).toBe(false);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('accepts an email of 254 characters and rejects 255', () => {
    const email = (length: number) => `${'a'.repeat(length - '@example.com'.length)}@example.com`;
    expect(parseEmbedFreeAccessBody({ productSlug: 'kurs-ai', email: email(254) }).ok).toBe(true);
    expect(parseEmbedFreeAccessBody({ productSlug: 'kurs-ai', email: email(255) }).ok).toBe(false);
  });

  it('allows only exact HTTPS origins from the configured list', () => {
    const allowed = sanitizeAllowedEmbedOrigins([
      'https://landing.example.com',
      'https://sellf.techskills.academy/',
      'http://localhost:3000',
    ]);

    expect(isAllowedEmbedOrigin('https://landing.example.com', allowed)).toBe(true);
    expect(isAllowedEmbedOrigin('https://sellf.techskills.academy', allowed)).toBe(true);
    expect(isAllowedEmbedOrigin('http://localhost:3000', allowed)).toBe(true);
    expect(isAllowedEmbedOrigin('https://evil.example.com', allowed)).toBe(false);
    expect(isAllowedEmbedOrigin('https://landing.example.com.evil.test', allowed)).toBe(false);
    expect(isAllowedEmbedOrigin(null, allowed)).toBe(false);
  });

  it('builds CORS headers without credentials and without wildcard fallback', () => {
    const headers = buildEmbedCorsHeaders('https://landing.example.com', [
      'https://landing.example.com',
    ]);

    expect(headers['Access-Control-Allow-Origin']).toBe('https://landing.example.com');
    expect(headers['Access-Control-Allow-Credentials']).toBeUndefined();
    expect(headers['Access-Control-Allow-Headers']).toBe('Content-Type, X-Sellf-Embed-Version');
    expect(headers.Vary).toBe('Origin');

    const deniedHeaders = buildEmbedCorsHeaders(null, ['https://landing.example.com']);
    expect(deniedHeaders['Access-Control-Allow-Origin']).toBeUndefined();
    expect(deniedHeaders['Access-Control-Allow-Credentials']).toBeUndefined();
  });

  it('accepts only the embed request fields owned by Sellf', () => {
    expect(parseEmbedCheckoutBody({ productSlug: 'kurs-ai', email: 'buyer@example.com' })).toEqual({
      ok: true,
      value: { locale: 'auto', productSlug: 'kurs-ai', email: 'buyer@example.com' },
    });

    expect(parseEmbedCheckoutBody({ productSlug: 'kurs-ai', successUrl: 'https://evil.example' })).toEqual({
      ok: false,
      error: 'Invalid request',
    });

    expect(parseEmbedCheckoutBody({ productId: 'product-id' })).toEqual({
      ok: false,
      error: 'Invalid request',
    });
  });

  it('carries the purchase source collected on the seller page (embed loader attribution)', () => {
    const attribution = { v: 1, consent: 'none', mode: 'url', last: { source: 'listmonk', medium: 'email' } };
    expect(parseEmbedCheckoutBody({ productSlug: 'kurs-ai', attribution })).toEqual({
      ok: true,
      value: { locale: 'auto', productSlug: 'kurs-ai', attribution },
    });
    expect(parseEmbedFreeAccessBody({ productSlug: 'kurs-ai', email: 'buyer@example.com', attribution })).toMatchObject({
      ok: true,
      value: { attribution },
    });
  });
});

interface SettingsRow { seller_id: string; allowed_embed_origins: string[] }

/** In-memory stand-in for the two tables the origin resolver reads. */
function fakeClient(adminIds: string[], settings: SettingsRow[]) {
  const settingsQuery = (rows: SettingsRow[]) => ({
    eq: (_col: string, value: string) => ({
      maybeSingle: async () => ({ data: rows.find((r) => r.seller_id === value) ?? null, error: null }),
    }),
    in: (_col: string, values: string[]) => {
      const filtered = rows.filter((r) => values.includes(r.seller_id));
      return { limit: async (n: number) => ({ data: filtered.slice(0, n), error: null }) };
    },
    limit: async (n: number) => ({ data: rows.slice(0, n), error: null }),
  });

  return {
    from: (table: string) => {
      if (table === 'admin_users') {
        return { select: async () => ({ data: adminIds.map((user_id) => ({ user_id })), error: null }) };
      }
      if (table === 'seller_embed_settings') return { select: () => settingsQuery(settings) };
      throw new Error(`unexpected table ${table}`);
    },
  } as unknown as ReturnType<typeof createAdminClient>;
}

describe('loadAllowedOriginsForProduct', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the seller row when the product has a seller', async () => {
    const client = fakeClient([], [{ seller_id: 'seller-1', allowed_embed_origins: ['https://seller.example'] }]);
    await expect(loadAllowedOriginsForProduct(client, 'seller-1')).resolves.toEqual(['https://seller.example']);
  });

  it('uses the shop admin row for a product without a seller', async () => {
    vi.stubEnv('SELLF_EMBED_ALLOWED_ORIGINS', 'https://env.example');
    const client = fakeClient(['admin-1'], [
      { seller_id: 'admin-1', allowed_embed_origins: ['https://shop.example'] },
    ]);
    await expect(loadAllowedOriginsForProduct(client, null)).resolves.toEqual(['https://shop.example']);
  });

  it('ignores rows that do not belong to an admin for a product without a seller', async () => {
    vi.stubEnv('SELLF_EMBED_ALLOWED_ORIGINS', 'https://env.example');
    const client = fakeClient(['admin-1'], [
      { seller_id: 'customer-1', allowed_embed_origins: ['https://other.example'] },
    ]);
    await expect(loadAllowedOriginsForProduct(client, null)).resolves.toEqual(['https://env.example']);
  });

  it('falls back to env when several admin rows make the choice ambiguous', async () => {
    vi.stubEnv('SELLF_EMBED_ALLOWED_ORIGINS', 'https://env.example');
    const client = fakeClient(['admin-1', 'admin-2'], [
      { seller_id: 'admin-1', allowed_embed_origins: ['https://one.example'] },
      { seller_id: 'admin-2', allowed_embed_origins: ['https://two.example'] },
    ]);
    await expect(loadAllowedOriginsForProduct(client, null)).resolves.toEqual(['https://env.example']);
  });

  describe('couponCode field', () => {
    it('accepts an optional coupon code and trims it', () => {
      expect(parseEmbedCheckoutBody({ productSlug: 'kurs-ai', couponCode: '  SAVE20 ' })).toEqual({
        ok: true,
        value: { locale: 'auto', productSlug: 'kurs-ai', couponCode: 'SAVE20' },
      });
    });

    it('treats an empty coupon code as absent', () => {
      expect(parseEmbedCheckoutBody({ productSlug: 'kurs-ai', couponCode: '   ' })).toEqual({
        ok: true,
        value: { locale: 'auto', productSlug: 'kurs-ai' },
      });
    });

    it.each([123, ['SAVE'], { code: 'SAVE' }, 'A'.repeat(65), 'SAVE 20', 'SAVE;DROP'])(
      'rejects malformed coupon code %j',
      (couponCode) => {
        expect(parseEmbedCheckoutBody({ productSlug: 'kurs-ai', couponCode })).toEqual({
          ok: false,
          error: 'Invalid request',
        });
      },
    );
  });
});
