/** CheckoutService (embed) applies the seller minimum to the price it would charge. @see src/lib/services/checkout.ts */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/stripe/server', () => ({ getStripeServer: vi.fn() }));
vi.mock('@/lib/stripe/checkout-config', () => ({ getCheckoutConfig: vi.fn(async () => { throw new Error('went past the price check'); }) }));

import { CheckoutService } from '@/lib/services/checkout';

describe('embedded checkout and the seller minimum', () => {
  it.each([
    ['one-time', { product_type: 'one_time', price: 3 }],
    ['subscription', { product_type: 'subscription', price: 0, recurring_price: 3 }],
  ])('refuses a %s price under the minimum', async (_name, fields) => {
    const product = { id: 'p', name: 'P', currency: 'PLN', allow_custom_price: true, custom_price_min: 5, ...fields };
    await expect(new CheckoutService().createStripeSession({ product, returnUrl: 'https://shop.example.com' } as never))
      .rejects.toThrow('at least 5 PLN');
  });
});
