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
import { markPostCheckoutMailSent } from '@/lib/auth/magic-link/retry';
import { buildPostCheckoutMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';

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
    expect(state.props[0].customerEmail).toMatch(/^s\*+@example\.com$/);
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
