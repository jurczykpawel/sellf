/**
 * The paid order behind a payment page link (E3-B10): only a paid guest purchase of the named
 * product yields the buyer's address; a refunded or disputed order yields none.
 * @see src/lib/auth/magic-link/payment-ref.ts
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ payment_status: 'paid' as string, metadata: { product_id: 'product-1' } as Record<string, unknown> }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/payment/verify-payment', async original => {
  const actual = await original<typeof import('@/lib/payment/verify-payment')>();
  return { ...actual, verifyPaymentIntent: async (id: string) => ({
    payment_intent_id: id, session_id: 'cs_test_cached', status: 'succeeded', payment_status: session.payment_status,
    customer_email: id + '@example.com', metadata: session.metadata, requires_login: true, send_magic_link: true,
    scenario: session.metadata.scenario, is_guest_purchase: true,
  }), verifyPaymentSession: async () => ({
    session_id: 'cs_test_abc', status: 'complete', payment_status: session.payment_status, customer_email: 'buyer@example.com',
    scenario: 'guest_purchase_new_user_with_account', is_guest_purchase: true, send_magic_link: true, requires_login: true,
    metadata: session.metadata,
  }) };
});
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
  from: (table: string) => table === 'shop_config'
    ? { select: () => ({ maybeSingle: async () => ({ data: { custom_settings: { default_locale: 'pl' } }, error: null }) }) }
    : { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { slug: 'widget' } }) }) }) },
}) }));

import { resolvePaymentRefBuyer } from '@/lib/auth/magic-link/payment-ref';

describe('resolvePaymentRefBuyer', () => {
  beforeEach(() => { session.payment_status = 'paid'; session.metadata = { product_id: 'product-1' }; });

  it('returns the address and the saved order language of a paid guest order for the named product @J791', async () => {
    session.metadata = { product_id: 'product-1', locale: 'en' };
    expect(await resolvePaymentRefBuyer('cs_test_abc', 'widget')).toEqual({ email: 'buyer@example.com', locale: 'en' });
    expect(await resolvePaymentRefBuyer('cs_test_abc', 'other')).toBeNull();
  });

  it('returns the device hash saved with the order, and none when it is missing or malformed', async () => {
    session.metadata = { product_id: 'product-1', sf_device: 'o'.repeat(43) };
    expect(await resolvePaymentRefBuyer('cs_test_abc', 'widget')).toMatchObject({ deviceBinding: 'o'.repeat(43) });
    session.metadata = { product_id: 'product-1', sf_device: 'x&b=1' };
    expect(await resolvePaymentRefBuyer('cs_test_abc', 'widget')).not.toHaveProperty('deviceBinding');
  });

  it('falls back to the shop language when the order has none saved', async () => {
    expect(await resolvePaymentRefBuyer('cs_test_abc', 'widget')).toEqual({ email: 'buyer@example.com', locale: 'pl' });
  });

  it.each(['refunded', 'disputed', 'unpaid'])('returns no address for a %s order', async status => {
    session.payment_status = status;
    expect(await resolvePaymentRefBuyer('cs_test_abc', 'widget')).toBeNull();
  });
});

it.each(['subscription_guest', 'partially_refunded'])('resolves a cached %s receipt by intent', async scenario => {
  const id = 'pi_' + crypto.randomUUID().replaceAll('-', '');
  session.metadata = { product_id: crypto.randomUUID(), scenario, locale: 'pl' };
  session.payment_status = 'paid';
  expect(await resolvePaymentRefBuyer(id, 'widget')).toMatchObject({ email: id + '@example.com' });
  for (const status of ['refunded', 'disputed']) {
    session.payment_status = status;
    expect(await resolvePaymentRefBuyer(id, 'widget')).toBeNull();
  }
});
