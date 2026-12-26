import { useSupabaseBuyerEmails } from '../helpers/buyer-email-setting';
useSupabaseBuyerEmails();
/**
 * E3-B10 / C-U7: the payment status URL carries the order id and travels in links and browser
 * history. A visitor who is not signed in sees only a masked address, and a link already delivered
 * for this purchase is not mailed again on every visit (the explicit resend stays on the page).
 */
import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { searchMessages } from '../helpers/mailpit';

const state = vi.hoisted(() => ({ email: '', productId: '', sessionId: '', created: 0, oto: false, props: [] as Record<string, unknown>[] }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/server', async () => {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  return { createClient: async () => {
    const db = createAdminClient();
    db.auth.getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: null });
    return db;
  } };
});
vi.mock('@/lib/payment/verify-payment', async original => {
  const actual = await original<typeof import('@/lib/payment/verify-payment')>();
  return { ...actual, verifyPaymentSession: async () => ({
    session_id: state.sessionId, status: 'complete', payment_status: 'paid', created: state.created,
    customer_email: state.email, scenario: 'guest_purchase_new_user_with_account', is_guest_purchase: true,
    send_magic_link: true, requires_login: true, metadata: { product_id: state.productId },
    ...(state.oto ? { oto_info: { has_oto: true, oto_product_slug: 'next-workshop' } } : {}),
  }) };
});
vi.mock('@/lib/embed/checkout-embed', () => ({ getSellfBaseUrl: () => process.env.SITE_URL }));
vi.mock('@/lib/utils/canonical-url', () => ({ getPublicBaseUrl: () => process.env.SITE_URL }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView', () => ({ default: () => null }));

import PaymentStatusPage from '@/app/[locale]/p/[slug]/payment-status/page';
import { markPostCheckoutMailSent, queueAuthMailRetry, scheduleGuestAccessMail } from '@/lib/auth/magic-link/retry';
import { buildPostCheckoutMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';
import { NextRequest } from 'next/server';
import { offerCookieName, readOfferPrefill } from '@/lib/payment/offer-prefill';
import { GET } from '@/app/api/oto/continue/route';

it('masks the address for an anonymous visitor and sends the link only until it was delivered', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const slug = `status-privacy-${crypto.randomUUID()}`;
  state.email = `status-privacy-${crypto.randomUUID()}@example.com`;
  state.sessionId = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
  state.created = Math.floor(Date.now() / 1000) - 60;
  const product = await db.from('products').insert({ name: 'Status privacy', slug, price: 10, currency: 'PLN', is_active: true }).select('id').single();
  expect(product.error).toBeNull();
  state.productId = product.data!.id;
  const visit = async () => {
    const element = await PaymentStatusPage({ params: Promise.resolve({ locale: 'pl', slug }), searchParams: Promise.resolve({ session_id: state.sessionId }) });
    state.props.push(element.props as Record<string, unknown>);
  };
  try {
    state.props = [];
    await visit();
    expect(state.props[0]).toMatchObject({ paymentStatus: 'magic_link_sent', autoSendMagicLink: true });
    expect(state.props[0].customerEmail).toMatch(/^s\*+@e\*+\.com$/);
    expect(state.props[0].customerEmailMasked).toBe(true);
    expect(JSON.stringify(state.props[0])).not.toContain(state.email);

    // The first link went out (from this page or the queue): later visits do not mail it again.
    await markPostCheckoutMailSent(state.email, buildPostCheckoutMagicLinkRedirect({ origin: process.env.SITE_URL!, productSlug: slug, locale: 'pl', sessionId: state.sessionId, paymentIntentId: undefined }), db);
    await visit();
    expect(state.props[1]).toMatchObject({ autoSendMagicLink: false });

    // Nor does the server-side send before an offer redirect.
    state.oto = true;
    const redirected = await visit().then(() => '', (error: Error) => error.message);
    expect(redirected).toMatch(/^redirect:/);
    expect(decodeURIComponent(redirected)).not.toContain(state.email);
    expect(await searchMessages(state.email)).toHaveLength(0);

    // A link delivered before this purchase does not count for it.
    state.created = Math.floor(Date.now() / 1000) + 60;
    state.oto = false;
    await visit();
    expect(state.props[2]).toMatchObject({ autoSendMagicLink: true });
  } finally {
    state.oto = false;
    await db.from('auth_mail_retries').delete().eq('email', state.email);
    await db.from('products').delete().eq('id', state.productId);
  }
});

it('forwards a guest\'s address into the offer only on the genuine first return, and never the name', async () => {
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const slug = `status-forward-${crypto.randomUUID()}`;
  const fullName = 'Jan Kowalski';
  state.email = `status-forward-${crypto.randomUUID()}@example.com`;
  state.sessionId = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
  state.created = Math.floor(Date.now() / 1000) - 60;
  state.oto = true;
  const product = await db.from('products').insert({ name: 'Status forward', slug, price: 10, currency: 'PLN', is_active: true }).select('id').single();
  expect(product.error).toBeNull();
  state.productId = product.data!.id;
  const tx = await db.from('payment_transactions').insert({ session_id: state.sessionId, product_id: state.productId, customer_email: state.email,
    amount: 1000, currency: 'PLN', status: 'completed', metadata: { full_name: fullName } }).select('id').single();
  expect(tx.error).toBeNull();
  const redirectOf = () => PaymentStatusPage({ params: Promise.resolve({ locale: 'pl', slug }), searchParams: Promise.resolve({ session_id: state.sessionId }) })
    .then(() => '', (error: Error) => error.message);
  // The offer receives the buyer from the cookie the route between sets.
  const offerParams = async (redirect: string) => {
    const response = await GET(new NextRequest(redirect.replace(/^redirect:/, '')));
    return new URLSearchParams({ ...readOfferPrefill(response.cookies.get(offerCookieName('next-workshop'))?.value) });
  };
  try {
    // The order scheduled the fallback link before the buyer came back: still the first return.
    expect(await scheduleGuestAccessMail(db, { email: state.email, productSlug: slug, locale: 'pl', order: state.sessionId })).toBe(true);
    const redirectTo = buildPostCheckoutMagicLinkRedirect({ origin: process.env.SITE_URL!, productSlug: slug, locale: 'pl', sessionId: undefined, paymentIntentId: undefined });
    const first = await offerParams(await redirectOf());
    expect(first.get('email')).toBe(state.email);
    expect(first.get('name')).toBeNull();

    // The first attempt was refused and queued (not sent): a later anonymous visit forwards neither
    // address nor name.
    await db.from('auth_mail_retries').delete().eq('email', state.email);
    await queueAuthMailRetry({ email: state.email, redirectTo, kind: 'post_checkout', code: 'rate_limited' });
    const replay = await redirectOf();
    expect(replay).toMatch(/^redirect:/);
    expect(replay).not.toContain(state.email);
    expect(replay).not.toContain(fullName);
    const replayed = await offerParams(replay);
    expect([replayed.get('email'), replayed.get('name')]).toEqual([null, null]);
  } finally {
    state.oto = false;
    await db.from('auth_mail_retries').delete().eq('email', state.email);
    await db.from('payment_transactions').delete().eq('id', tx.data?.id ?? '');
    await db.from('products').delete().eq('id', state.productId);
  }
});
