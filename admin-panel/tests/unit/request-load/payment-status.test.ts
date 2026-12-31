/** Return page after payment: known id format, 120 entries a minute per address. @see payment-status/page.tsx */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { forgetUsage, newVisitor, visitor, awayFromMinuteEnd } from './visitor';

const stripe = vi.hoisted(() => ({ session: vi.fn(), intent: vi.fn() }));
const db = vi.hoisted(() => () => {
  const product = { id: 'p1', name: 'Kurs', slug: 'kurs', description: '', icon: '', price: 100, currency: 'PLN' };
  const query: Record<string, unknown> = { single: async () => ({ data: product, error: null }), maybeSingle: async () => ({ data: null }) };
  for (const name of ['select', 'eq', 'limit']) query[name] = () => query;
  return { auth: { getUser: async () => ({ data: { user: null } }) }, from: () => query };
});
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': visitor.ip }), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => db(), createPublicClient: db }));
vi.mock('@/lib/supabase/admin', async original => ({ ...await original<typeof import('@/lib/supabase/admin')>(), createAdminClient: db }));
vi.mock('@/lib/payment/verify-payment', async original => ({ ...await original<typeof import('@/lib/payment/verify-payment')>(), verifyPaymentSession: stripe.session, verifyPaymentIntent: stripe.intent }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView', () => ({ default: () => null }));
import PaymentStatusPage from '@/app/[locale]/p/[slug]/payment-status/page';

const open = async (query: Record<string, string>) => (await PaymentStatusPage({
  params: Promise.resolve({ locale: 'en', slug: 'kurs' }), searchParams: Promise.resolve(query),
}) as ReactElement<{ paymentStatus: string; errorMessage: string; autoRefresh?: boolean }>).props;

beforeEach(() => {
  newVisitor();
  stripe.session.mockReset().mockResolvedValue({ status: 'open' });
  stripe.intent.mockReset().mockResolvedValue({ status: 'processing' });
});
afterEach(() => forgetUsage());

describe('payment status page', () => {
  it('asks Stripe on every 3-second refresh of a paying buyer', async () => {
    await awayFromMinuteEnd();
    for (let i = 0; i < 20; i++) expect((await open({ session_id: 'cs_test_a1B2c3' })).paymentStatus).toBe('processing');
    expect(stripe.session).toHaveBeenCalledTimes(20);
    expect((await open({ payment_intent: 'pi_3Abc' })).paymentStatus).toBe('processing');
    expect(stripe.intent).toHaveBeenCalledTimes(1);
  });

  it.each([{ session_id: 'abc' }, { session_id: 'cs_test_' }, { payment_intent: 'pi_x/../y' }] as Record<string, string>[])(
    'shows the invalid session screen without asking Stripe: %o', async query => {
      expect(await open(query)).toMatchObject({ paymentStatus: 'failed', errorMessage: 'invalidSession' });
      expect(stripe.session).not.toHaveBeenCalled();
      expect(stripe.intent).not.toHaveBeenCalled();
    });

  it('shows processing and keeps refreshing from the 121st entry in a minute, then the result again', async () => {
    await awayFromMinuteEnd(45);
    for (let i = 0; i < 120; i++) await open({ session_id: 'cs_test_a1B2c3' });
    stripe.session.mockClear();
    expect(await open({ session_id: 'cs_test_a1B2c3' })).toMatchObject({ paymentStatus: 'processing', autoRefresh: true, errorMessage: '' });
    expect(stripe.session).not.toHaveBeenCalled();
    await forgetUsage();
    stripe.session.mockResolvedValue({ status: 'expired' });
    expect(await open({ session_id: 'cs_test_a1B2c3' })).toMatchObject({ paymentStatus: 'expired', autoRefresh: false });
    expect(stripe.session).toHaveBeenCalledTimes(1);
  }, 120_000);
});
