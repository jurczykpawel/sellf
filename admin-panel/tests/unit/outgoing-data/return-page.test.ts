/**
 * The page after payment hands the buyer's e-mail to the offer cookie or thank-you address only in
 * the buyer's own browser, and the name only to the signed-in owner of the order: signed in, or holding the device cookie saved with the order. An order
 * without that hash (embed, older orders) forwards on the first return within 60 minutes of payment.
 * REQUIRES: Supabase running locally.
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { deviceBindingFor } from '@/lib/auth/magic-link/device-binding';
import { offerCookieName, readOfferPrefill } from '@/lib/payment/offer-prefill';
import { GET } from '@/app/api/oto/continue/route';

const state = vi.hoisted(() => ({ email: '', productId: '', sessionId: '', created: 0, binding: '', cookie: '', user: null as null | { id: string; email: string } }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers(state.cookie ? { cookie: `sf_ml_dev=${state.cookie}` } : {}) }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/server', async () => {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  return { createClient: async () => {
    const db = createAdminClient();
    db.auth.getUser = vi.fn().mockResolvedValue({ data: { user: state.user }, error: null });
    return db;
  } };
});
vi.mock('@/lib/payment/verify-payment', async original => ({
  ...await original<typeof import('@/lib/payment/verify-payment')>(),
  verifyPaymentSession: async () => ({
    session_id: state.sessionId, status: 'complete', payment_status: 'paid', created: state.created,
    customer_email: state.email, access_granted: true, scenario: 'guest_purchase_new_user_with_account', is_guest_purchase: true,
    send_magic_link: false, requires_login: false,
    metadata: { product_id: state.productId, ...(state.binding ? { sf_device: state.binding } : {}) },
    oto_info: { has_oto: true, oto_product_slug: 'next-workshop' },
  }),
}));
vi.mock('@/lib/auth/magic-link/request', () => ({ sendTrustedMagicLink: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/embed/checkout-embed', () => ({ getSellfBaseUrl: () => process.env.SITE_URL }));
vi.mock('@/lib/utils/canonical-url', async original => ({ ...await original<object>(), getPublicBaseUrl: () => process.env.SITE_URL }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView', () => ({ default: () => null }));

import PaymentStatusPage from '@/app/[locale]/p/[slug]/payment-status/page';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const slug = `outgoing-return-${crypto.randomUUID()}`;
const name = 'Jan Kowalski';
const device = 'd'.repeat(43);
const sessions: string[] = [];
const accounts: string[] = [];

beforeAll(async () => {
  const product = await db.from('products').insert({ name: 'Return page', slug, price: 10, currency: 'PLN', is_active: true }).select('id').single();
  expect(product.error).toBeNull();
  state.productId = product.data!.id;
});
afterAll(async () => {
  await db.from('payment_transactions').delete().in('session_id', sessions);
  await db.from('products').delete().eq('id', state.productId);
  await Promise.all(accounts.map(id => db.auth.admin.deleteUser(id)));
});

/** An order paid `minutesAgo`, then its return address opened by a browser. */
async function opened(order: { minutesAgo?: number; bound?: boolean }, visitor: { cookie?: string; signedIn?: 'owner' | 'other' }) {
  state.email = `outgoing-return-${crypto.randomUUID()}@example.com`;
  state.sessionId = `cs_test_${crypto.randomUUID().replaceAll('-', '')}`;
  sessions.push(state.sessionId);
  const paid = new Date(Date.now() - (order.minutesAgo ?? 1) * 60_000);
  state.created = Math.floor(paid.getTime() / 1000);
  state.binding = order.bound ? deviceBindingFor(device)! : '';
  state.cookie = visitor.cookie ?? '';
  state.user = null;
  if (visitor.signedIn) {
    const created = await db.auth.admin.createUser({ email: state.email, email_confirm: true });
    expect(created.error).toBeNull();
    accounts.push(created.data.user!.id);
    state.user = { id: created.data.user!.id, email: state.email };
  }
  const tx = await db.from('payment_transactions').insert({ session_id: state.sessionId, product_id: state.productId, customer_email: state.email,
    user_id: visitor.signedIn === 'owner' ? state.user!.id : null, amount: 1000, currency: 'PLN', status: 'completed', metadata: { full_name: name }, created_at: paid.toISOString() });
  expect(tx.error).toBeNull();
  const location = await PaymentStatusPage({ params: Promise.resolve({ locale: 'pl', slug }), searchParams: Promise.resolve({ session_id: state.sessionId }) })
    .then(() => '', (error: Error) => error.message);
  expect(location).toMatch(/^redirect:/);
  const response = await GET(new NextRequest(location.slice('redirect:'.length)));
  const { email, name: forwardedName } = readOfferPrefill(response.cookies.get(offerCookieName('next-workshop'))?.value);
  return { email: email ?? null, name: forwardedName ?? null };
}
const forwarded = () => ({ email: state.email, name: null });
const withheld = { email: null, name: null };

describe('order with the device hash of its browser', () => {
  it('forwards to that browser', async () => expect(await opened({ bound: true }, { cookie: device })).toEqual(forwarded()));
  it('forwards to that browser a week later', async () => expect(await opened({ bound: true, minutesAgo: 10_000 }, { cookie: device })).toEqual(forwarded()));
  it('forwards nothing to a browser with another cookie', async () => expect(await opened({ bound: true }, { cookie: 'e'.repeat(43) })).toEqual(withheld));
  it('forwards nothing to a browser without a cookie', async () => expect(await opened({ bound: true }, {})).toEqual(withheld));
});

describe('order without a device hash', () => {
  it('forwards on a return right after payment', async () => expect(await opened({}, {})).toEqual(forwarded()));
  it('forwards nothing a day after payment', async () => expect(await opened({ minutesAgo: 24 * 60 }, {})).toEqual(withheld));
});

describe('signed-in buyer', () => {
  it('gets the e-mail and the name a week after payment', async () =>
    expect(await opened({ minutesAgo: 10_000, bound: true }, { signedIn: 'owner' })).toEqual({ email: state.email, name }));
  it('gets no name from an order that is not on their account', async () =>
    expect((await opened({ bound: true }, { signedIn: 'other' })).name).toBeNull());
});
