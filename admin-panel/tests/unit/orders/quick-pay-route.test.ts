/** The return address of an online payment keeps the expiry of the buyer's own order link. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const createSession = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ url: 'https://checkout.stripe.com/c/pay/cs' })));
vi.mock('@/lib/orders/quick-pay', () => ({
  createQuickPaySession: createSession, QuickPayInProgressError: class extends Error {},
  quoteOrderPayment: () => ({ mode: 'settle', amount: 8000, currency: 'PLN' }),
}));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: async () => true }));
vi.mock('@/lib/stripe/server', () => ({ getStripeServer: async () => ({}) }));
vi.mock('@/lib/embed/checkout-embed', () => ({ getSellfBaseUrl: () => 'https://shop.example' }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => {
  const query = { select: () => query, eq: () => query, single: async () => ({ data: { metadata: { locale: 'pl' }, products: { name: 'Course' } } }) };
  return { from: () => query };
} }));

import { POST } from '@/app/api/orders/[orderId]/pay/route';
import { signTransferToken } from '@/lib/orders/transfer-token';

const orderId = '10000000-0000-4000-8000-000000000001';
beforeEach(() => { vi.stubEnv('CHECKOUT_BINDING_SECRET', 'route-test-secret'); });

describe('online payment from the order link', () => {
  it('returns the buyer to the same link, not to a fresh 61-day one', async () => {
    const token = signTransferToken(orderId, Math.floor(Date.now() / 1000) - 60 * 86400);
    const response = await POST(new NextRequest(`https://shop.example/api/orders/${orderId}/pay`, {
      method: 'POST', body: JSON.stringify({ token, expectedAmount: 8000 }),
    }), { params: Promise.resolve({ orderId }) });

    expect(response.status).toBe(200);
    expect(createSession.mock.calls[0][4]).toMatchObject({ returnUrl: `https://shop.example/pl/order/${orderId}/transfer?token=${token}` });
  });
});
