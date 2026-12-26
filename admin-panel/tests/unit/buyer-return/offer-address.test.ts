/**
 * The offer address carries no buyer data: the page after payment hands it to the offer checkout in a
 * short HttpOnly cookie of the offer product, set by a route between the two.
 * REQUIRES: Supabase running locally.
 */
import { createClient } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { deviceBindingFor } from '@/lib/auth/magic-link/device-binding';
import { offerCookieName, readOfferPrefill } from '@/lib/payment/offer-prefill';
import { buildOtoRedirectUrl, validateOtoRedirectUrl } from '@/lib/payment/oto-redirect';
import { GET } from '@/app/api/oto/continue/route';

const state = vi.hoisted(() => ({ email: '', productId: '', sessionId: '', cookie: '', passParams: false, user: null as null | { id: string; email: string } }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers(state.cookie ? { cookie: `sf_ml_dev=${state.cookie}` } : {}) }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/server', async () => {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  return { createClient: async () => {
    const db = createAdminClient();
    db.auth.getUser = vi.fn(async () => ({ data: { user: state.user }, error: null })) as unknown as typeof db.auth.getUser;
    return db;
  } };
});
vi.mock('@/lib/payment/verify-payment', async original => ({
  ...await original<typeof import('@/lib/payment/verify-payment')>(),
  verifyPaymentSession: async () => ({ session_id: state.sessionId, status: 'complete', payment_status: 'paid', created: Math.floor(Date.now() / 1000),
    customer_email: state.email, access_granted: true, is_guest_purchase: true, send_magic_link: false, requires_login: false,
    metadata: { product_id: state.productId, sf_device: deviceBindingFor('d'.repeat(43)) },
    oto_info: { has_oto: true, oto_product_slug: 'next-offer', coupon_code: 'OTO-1', expires_at: new Date(Date.now() + 600_000).toISOString(),
      downsell_product_slug: 'cheaper-offer', downsell_code: 'DOWN-1', downsell_expires_at: new Date(Date.now() + 900_000).toISOString() } }),
}));
vi.mock('@/lib/utils/canonical-url', async original => ({ ...await original<object>(), getPublicBaseUrl: () => 'http://localhost:3000' }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView', () => ({ default: () => null }));

import PaymentStatusPage from '@/app/[locale]/p/[slug]/payment-status/page';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const slug = `br-offer-${crypto.randomUUID()}`;
const sessions: string[] = [];
const account = { id: '', email: `br-offer-account-${crypto.randomUUID()}@example.com` };
beforeAll(async () => {
  account.id = (await db.auth.admin.createUser({ email: account.email, email_confirm: true })).data.user!.id;
  state.productId = (await db.from('products').insert({ name: 'Offer source', slug, price: 10, currency: 'PLN', is_active: true }).select('id').single()).data!.id;
});
afterAll(async () => {
  await db.from('payment_transactions').delete().in('session_id', sessions);
  await db.from('products').delete().eq('id', state.productId);
  await db.auth.admin.deleteUser(account.id);
});

/** The page's redirect, then the route's: the offer address and the cookies the browser receives. */
async function returned(cookie: string, visitor: 'guest' | 'buyer' | 'other account' = 'guest') {
  state.cookie = cookie;
  state.user = visitor === 'guest' ? null : account;
  state.email = visitor === 'buyer' ? account.email : `br-offer-${crypto.randomUUID()}@example.com`;
  state.sessionId = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
  sessions.push(state.sessionId);
  const { error } = await db.from('payment_transactions').insert({ session_id: state.sessionId, product_id: state.productId, customer_email: state.email,
    amount: 1000, currency: 'PLN', status: 'completed', metadata: { full_name: 'Jan Kowalski' }, user_id: visitor === 'buyer' ? account.id : null });
  expect(error).toBeNull();
  const hop = await PaymentStatusPage({ params: Promise.resolve({ locale: 'pl', slug }), searchParams: Promise.resolve({ session_id: state.sessionId }) })
    .then(() => '', (error: Error) => error.message.replace('redirect:', ''));
  expect(new URL(hop).pathname).toBe('/api/oto/continue');
  for (const secret of [state.email, state.sessionId, 'Kowalski']) expect(decodeURIComponent(hop)).not.toContain(secret);
  const response = await GET(new NextRequest(hop));
  const offer = new URL(response.headers.get('location')!);
  const read = (product: string) => readOfferPrefill(response.cookies.get(offerCookieName(product))?.value);
  return { response, offer, read };
}

describe('offer after a purchase', () => {
  it('gives a signed-in buyer a filled offer from a cookie, with nothing about the buyer in the address', async () => {
    const { response, offer, read } = await returned('d'.repeat(43), 'buyer');
    expect(offer.pathname).toBe('/pl/checkout/next-offer');
    expect([...offer.searchParams.keys()].sort()).toEqual(['coupon', 'downsell_coupon', 'downsell_slug', 'oto']);
    const back = `/pl/p/${slug}/payment-status?session_id=${state.sessionId}&offer_declined=1`;
    for (const product of ['next-offer', 'cheaper-offer']) expect(read(product)).toEqual({ email: state.email, name: 'Jan Kowalski', back });
    const set = response.headers.getSetCookie().find(c => c.startsWith(`${offerCookieName('next-offer')}=`))!;
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=lax/i);
    expect(Number(set.match(/Max-Age=(\d+)/i)![1])).toBeGreaterThan(500);
    expect(Number(set.match(/Max-Age=(\d+)/i)![1])).toBeLessThanOrEqual(600);
  });

  it('gives a guest\'s own browser the address of the order and no name', async () => {
    const { read } = await returned('d'.repeat(43));
    expect(read('next-offer')).toEqual({ email: state.email, back: `/pl/p/${slug}/payment-status?session_id=${state.sessionId}&offer_declined=1` });
  });

  it('gives another account no name from this order', async () => {
    const { read } = await returned('d'.repeat(43), 'other account');
    expect(read('next-offer')).not.toHaveProperty('name');
  });

  it('gives a copied link the offer and the way back, without the buyer\'s address or name', async () => {
    const { read } = await returned('e'.repeat(43));
    expect(read('next-offer')).toEqual({ back: `/pl/p/${slug}/payment-status?session_id=${state.sessionId}&offer_declined=1` });
  });

  it('sends an unreadable ticket to the shop without a cookie', async () => {
    const response = await GET(new NextRequest('http://localhost:3000/api/oto/continue?t=forged'));
    expect(response.headers.get('location')).toBe('http://localhost:3000/');
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('counts an offer address without an e-mail as complete', () => {
    const built = buildOtoRedirectUrl({ locale: 'pl', otoProductSlug: 'next-offer', couponCode: 'OTO-1', baseUrl: 'http://localhost:3000' });
    expect(built.hasAllRequiredParams).toBe(true);
    expect(validateOtoRedirectUrl(built.url).valid).toBe(true);
  });
});
