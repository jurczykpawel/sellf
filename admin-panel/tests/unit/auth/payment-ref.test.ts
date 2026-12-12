/**
 * The paid order behind a payment page link (E3-B10): only a paid guest purchase of the named
 * product yields the buyer's address; a refunded or disputed order yields none.
 * @see src/lib/auth/magic-link/payment-ref.ts
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ payment_status: 'paid' as string }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/payment/verify-payment', async original => {
  const actual = await original<typeof import('@/lib/payment/verify-payment')>();
  return { ...actual, verifyPaymentSession: async () => ({
    session_id: 'cs_test_abc', status: 'complete', payment_status: session.payment_status, customer_email: 'buyer@example.com',
    scenario: 'guest_purchase_new_user_with_account', is_guest_purchase: true, send_magic_link: true, requires_login: true,
    metadata: { product_id: 'product-1' },
  }) };
});
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { slug: 'widget' } }) }) }) }),
}) }));

import { resolvePaymentRefEmail } from '@/lib/auth/magic-link/payment-ref';

describe('resolvePaymentRefEmail', () => {
  beforeEach(() => { session.payment_status = 'paid'; });

  it('returns the address of a paid guest order for the named product', async () => {
    expect(await resolvePaymentRefEmail('cs_test_abc', 'widget')).toBe('buyer@example.com');
    expect(await resolvePaymentRefEmail('cs_test_abc', 'other')).toBeNull();
  });

  it.each(['refunded', 'disputed', 'unpaid'])('returns no address for a %s order', async status => {
    session.payment_status = status;
    expect(await resolvePaymentRefEmail('cs_test_abc', 'widget')).toBeNull();
  });
});
