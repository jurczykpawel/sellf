/**
 * A payment refused on the bank's page returns to the status page while its checkout is still open.
 * @see src/app/[locale]/p/[slug]/payment-status/page.tsx
 */
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const stripe = vi.hoisted(() => ({ intent: {} as Record<string, unknown> }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/supabase/server', async () => {
  const { createAdminClient } = await import('@/lib/supabase/admin');
  return { createClient: async () => {
    const db = createAdminClient();
    db.auth.getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: null });
    return db;
  } };
});
vi.mock('@/lib/rate-limiting', async original => ({
  ...await original<typeof import('@/lib/rate-limiting')>(), checkRateLimit: async () => true,
}));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({
  checkout: { sessions: { retrieve: async (id: string) => ({
    id, mode: 'payment', status: 'open', payment_status: 'unpaid', metadata: {}, payment_intent: stripe.intent, created: 1,
  }) } },
  paymentIntents: { retrieve: async (id: string) => ({ id, metadata: {}, created: 1, ...stripe.intent }) },
}) }));
vi.mock('@/app/[locale]/p/[slug]/payment-status/components/PaymentStatusView', () => ({ default: () => null }));

import PaymentStatusPage from '@/app/[locale]/p/[slug]/payment-status/page';

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const slug = `status-declined-${crypto.randomUUID()}`;
beforeAll(async () => {
  expect((await db.from('products').insert({ name: 'Declined', slug, price: 20, currency: 'PLN', is_active: true })).error).toBeNull();
});
afterAll(async () => { await db.from('products').delete().eq('slug', slug); });

const id = crypto.randomUUID().replaceAll('-', '');
const open = async (searchParams: { session_id?: string; payment_intent?: string }) =>
  (await PaymentStatusPage({ params: Promise.resolve({ locale: 'pl', slug }), searchParams: Promise.resolve(searchParams) })).props;

for (const reference of [{ session_id: `cs_test_${id}` }, { payment_intent: `pi_${id}` }]) {
  const kind = Object.keys(reference)[0];
  it(`${kind}: a refused payment is shown as failed, with a way back`, async () => {
    stripe.intent = { status: 'requires_payment_method', last_payment_error: { code: 'payment_intent_authentication_failure' } };
    expect(await open(reference)).toMatchObject({ paymentStatus: 'failed', errorMessage: 'paymentDeclined', accessGranted: false, autoRefresh: false });
  });
  it.each(['processing', 'requires_action'])(`${kind}: an undecided payment (%s) keeps checking`, async status => {
    // An earlier refusal stays on the intent while the next attempt is under way.
    stripe.intent = { status, last_payment_error: { code: 'card_declined' } };
    expect(await open(reference)).toMatchObject({ paymentStatus: 'processing', autoRefresh: true });
  });
}
