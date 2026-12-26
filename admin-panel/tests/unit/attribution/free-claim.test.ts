/**
 * The source of a guest free signup is kept under the request id that the mailed link carries,
 * so only that request's link records it: another visitor's form for the same address cannot.
 * @see src/lib/attribution/store.ts
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pending = vi.hoisted(() => new Map<string, { last?: { source?: string }; consent?: string }>());
const recorded = vi.hoisted(() => [] as unknown[]);
const rpc = vi.hoisted(() => vi.fn(async (name: string, args: Record<string, never>) => {
  if (name === 'store_checkout_attribution') pending.set(args.p_ref, args.p_payload);
  if (name === 'record_free_attribution_from_ref') { recorded.push(pending.get(args.p_ref) ?? null); pending.delete(args.p_ref); }
  return { error: null };
}));
const requestMagicLink = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/magic-link/request', () => ({ requestMagicLink }));
vi.mock('@/lib/integrations/public-config', () => ({ getPublicIntegrationsConfig: async () => null }));
const table = vi.hoisted(() => (name: string) => {
  const row = name === 'products' ? { id: 'product-1', is_active: true } : null;
  const query = { select: () => query, eq: () => query, single: async () => ({ data: row }), maybeSingle: async () => ({ data: row }) };
  return query;
});
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'ania', email: 'ania@example.com' } } }) }, from: table,
}) }));
vi.mock('@/lib/services/free-product-access', () => ({ grantFreeProductAccess: async () => ({ accessGranted: true }) }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); } }));

import { POST } from '@/app/api/auth/magic-link/route';
import { GET } from '@/app/[locale]/auth/product-access/route';

const signUp = async (grantRequestId: string | undefined, source: string) => {
  requestMagicLink.mockResolvedValueOnce({ ok: true, ...(grantRequestId ? { grantRequestId } : {}) });
  const response = await POST(new Request('http://localhost/api/auth/magic-link', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: `sellf_consent_v3=${encodeURIComponent(JSON.stringify({ categories: ['marketing'] }))}` },
    body: JSON.stringify({ email: 'ania@example.com', captchaToken: 't', flow: 'free_product', productSlug: 'guide',
      attribution: { v: 1, consent: 'marketing', mode: 'url', last: { source } } }),
  }));
  expect(await response.json()).toEqual({ ok: true });
};
const follow = (grantRequestId?: string) =>
  expect(GET(new Request(`http://localhost/auth/product-access?product=guide${grantRequestId ? `&free_grant=${grantRequestId}` : ''}`)))
    .rejects.toThrow('NEXT_REDIRECT');

const ANIA = '00000000-0000-4000-8000-00000000000a';
const STRANGER = '00000000-0000-4000-8000-00000000000b';

beforeEach(() => { pending.clear(); recorded.length = 0; });

describe('source of a guest free signup', () => {
  it('records the source and consent of the request whose link was followed, whoever else signed that address up', async () => {
    await signUp(ANIA, 'anias-newsletter');
    await signUp(STRANGER, 'planted');
    await follow(ANIA);
    expect(recorded).toEqual([expect.objectContaining({ consent: 'marketing', last: expect.objectContaining({ source: 'anias-newsletter' }) })]);
  });

  it('grants nothing and records no source for a link without a request id', async () => {
    await signUp(undefined, 'planted');
    expect(pending.size).toBe(0);
    await follow();
    expect(recorded).toEqual([]);
  });
});
