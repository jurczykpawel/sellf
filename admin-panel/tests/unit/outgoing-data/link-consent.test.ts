/**
 * A checkout link carries where the buyer came from, never the buyer's consent: the level comes from
 * the checkout page and, on the shop's own pages with the Sellf banner, from its cookie.
 */
import { describe, expect, it, vi } from 'vitest';
import { collectAttribution } from '@/lib/attribution/collect';
import { normalizeAttribution } from '@/lib/attribution/normalize';
import { resolveRequestConsent } from '@/lib/consent/server';

const config = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('@/lib/integrations/public-config', () => ({ getPublicIntegrationsConfig: async () => config.current }));

import { attributionRequestContext } from '@/lib/attribution/store';

const now = Date.now();
const touch = (source: string) => ({ source, medium: null, campaign: null, content: null, term: null, id: null, referrer_host: null, landing_path: '/x', at: new Date(now - 1000).toISOString() });
const link = `https://shop.example/checkout/p?sf_a=${Buffer.from(JSON.stringify({ v: 1, consent: 'marketing', mode: 'stored',
  first: touch('first-ad'), last: touch('seller-page'), sessions_count: 4, first_seen_at: new Date(now - 5000).toISOString(),
  click: { type: 'fbclid', value: 'abc' } })).toString('base64url')}`;
const opened = (consent: 'none' | 'analytics' | 'marketing') => collectAttribution({ href: link, referrer: '', now, consent, stored: null }).payload;

const sellf = { consent_provider: 'sellf' };
const external = { consent_provider: 'external', external_consent: { adapter: 'custom', snippet: [], mapping: { cookie: 'c' } } };
const accepted = new Headers({ cookie: `sellf_consent_v3=${encodeURIComponent(JSON.stringify({ categories: ['necessary', 'analytics', 'marketing'] }))}` });

describe('the collector', () => {
  it('keeps the source of the link and records none for a buyer who has not answered', () => {
    expect(opened('none')).toMatchObject({ consent: 'none', last: { source: 'seller-page' }, first: null, sessions_count: null, click: null });
  });
  it('takes history without the click id at the analytics level', () => {
    expect(opened('analytics')).toMatchObject({ consent: 'analytics', first: { source: 'first-ad' }, sessions_count: 4, click: null });
  });
  it('takes first visit and click id when the buyer accepted marketing here', () => {
    expect(opened('marketing')).toMatchObject({ consent: 'marketing', first: { source: 'first-ad' }, click: { type: 'fbclid', value: 'abc' } });
  });
});

describe("the server on the shop's own pages", () => {
  const stored = async (headers: Headers, page?: 'seller') => normalizeAttribution(
    { v: 1, consent: 'marketing', mode: 'stored', first: touch('first-ad'), last: touch('seller-page'), click: { type: 'fbclid', value: 'abc' } },
    await attributionRequestContext(headers, page));

  it('records none with the source when the Sellf banner has no answer', async () => {
    config.current = sellf;
    expect(await stored(new Headers())).toMatchObject({ consent: 'none', last: { source: 'seller-page' }, first: null, click: null });
    expect(resolveRequestConsent(sellf, null, 'marketing')).toBe('none');
    expect(resolveRequestConsent(null, null, 'marketing')).toBe('none');
  });
  it('records the answer of the banner cookie', async () => {
    config.current = sellf;
    expect(await stored(accepted)).toMatchObject({ consent: 'marketing', click: { type: 'fbclid' } });
  });
  it("still takes the page's declaration with the seller's consent system", async () => {
    config.current = external;
    expect(await stored(new Headers())).toMatchObject({ consent: 'marketing' });
    expect(resolveRequestConsent(external, null, 'marketing')).toBe('marketing');
  });
  it("still takes the declaration of a seller's page using the embed", async () => {
    config.current = sellf;
    expect(await stored(new Headers(), 'seller')).toMatchObject({ consent: 'marketing', click: { type: 'fbclid' } });
  });
});
