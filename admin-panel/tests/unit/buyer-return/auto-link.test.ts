/**
 * The page after payment sends the sign-in link by itself only for 7 days after payment (the sent marker
 * is kept that long); later only the buyer's resend button sends.
 * REQUIRES: Supabase running locally.
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ email: '', productId: '', created: 0, offer: false }));
const send = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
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
vi.mock('@/lib/payment/verify-payment', async original => ({
  ...await original<typeof import('@/lib/payment/verify-payment')>(),
  verifyPaymentSession: async () => ({ session_id: 'cs_test_brauto', status: 'complete', payment_status: 'paid', created: state.created,
    customer_email: state.email, access_granted: true, is_guest_purchase: true, send_magic_link: true, requires_login: true,
    metadata: { product_id: state.productId }, oto_info: state.offer ? { has_oto: true, oto_product_slug: 'next-offer' } : { has_oto: false } }),
}));
vi.mock('@/lib/auth/magic-link/request', () => ({ sendTrustedMagicLink: send }));
vi.mock('@/lib/events/mail', () => ({ purchaseEventMail: async () => ({}) }));
vi.mock('@/lib/auth/magic-link/payment-ref', () => ({ buyerOrderLocale: async () => 'pl' }));
vi.mock('@/lib/utils/canonical-url', async original => ({ ...await original<object>(), getPublicBaseUrl: () => 'http://localhost:3000' }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView', () => ({ default: () => null }));

import PaymentStatusPage from '@/app/[locale]/p/[slug]/payment-status/page';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const slug = `br-auto-${crypto.randomUUID()}`;
beforeAll(async () => {
  state.productId = (await db.from('products').insert({ name: 'Auto link', slug, price: 10, currency: 'PLN', is_active: true }).select('id').single()).data!.id;
});
afterAll(async () => { await db.from('products').delete().eq('id', state.productId); });

async function open(daysAgo: number, offer: boolean) {
  send.mockClear();
  Object.assign(state, { offer, email: `br-auto-${crypto.randomUUID()}@example.com`, created: Math.floor(Date.now() / 1000 - daysAgo * 86400) });
  return PaymentStatusPage({ params: Promise.resolve({ locale: 'pl', slug }), searchParams: Promise.resolve({ session_id: 'cs_test_brauto' }) })
    .then(page => (page as { props: { autoSendMagicLink?: boolean } }).props.autoSendMagicLink, () => undefined);
}

describe('automatic sign-in link', () => {
  it('is left to the page within 7 days of payment', async () => expect(await open(6.9, false)).toBe(true));
  it('is not sent by itself after 8 days', async () => expect(await open(8, false)).toBe(false));
  it('is sent before the offer within 7 days', async () => { await open(1, true); expect(send).toHaveBeenCalledTimes(1); });
  it('is not sent before the offer after 8 days', async () => { await open(8, true); expect(send).not.toHaveBeenCalled(); });
});
