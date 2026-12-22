/** A coupon makes an order free in the buyer currency exactly when it does so in the product currency.
 * @see src/lib/fx/buyer.ts
 */
import { expect, it } from 'vitest';
import { priceCheckoutOrder } from '@/lib/orders/checkout-order';
import type { CheckoutOrderInput } from '@/lib/orders/checkout-order';

const product = { id: 'main', slug: 'main', name: 'Main', currency: 'PLN', vat_exempt: true, price_includes_vat: true };
const quotes = { EUR: 0.2298162, USD: 0.2459934, JPY: 38.25 };
type Currency = keyof typeof quotes;
const fx = (currency: Currency) => ({ currency, rounding: true, quote: {
  fx_rate: quotes[currency], fx_rate_mid: 0.2, fx_margin_bps: 200, fx_source: 'ecb', fx_rate_at: '2026-12-18T15:00:00Z' } });
const coupon = (discount_value: number, discount_type: 'fixed' | 'set_price' | 'percentage' = 'fixed') =>
  ({ id: 'c', code: 'C', discount_type, discount_value, exclude_order_bumps: false, allowed_product_ids: [] });
function price(fields: Partial<CheckoutOrderInput>, currency?: Currency) {
  const result = priceCheckoutOrder({ uiMode: 'elements', product, unitPrice: 99.99, quantity: 1, bumps: [], coupon: null,
    checkoutConfig: { tax_mode: 'local' }, ...fields, fx: currency && fx(currency) } as CheckoutOrderInput);
  if (!result.ok) throw new Error(result.error);
  return result;
}

it.each(['EUR', 'USD', 'JPY'] as const)('gives a fully covered order for free in %s', currency => {
  for (const value of [99.99, 150]) {
    expect(price({ coupon: coupon(value) }).isFree).toBe(true);
    expect(price({ coupon: coupon(value) }, currency)).toMatchObject({ isFree: true, totalMinor: 0 });
  }
});
it('covers add-ons and quantity like the product currency', () => {
  const bumps = [{ product: { ...product, id: 'extra' }, price: 30, orderBumpId: 'b', accessDuration: null }];
  expect(price({ quantity: 2, bumps, coupon: coupon(229.98) }, 'EUR')).toMatchObject({ isFree: true, totalMinor: 0 });
  expect(price({ quantity: 2, bumps, coupon: { ...coupon(199.98), exclude_order_bumps: true } }, 'EUR'))
    .toMatchObject({ isFree: false, totalMinor: 700 });
});
it('agrees with the product currency for every price and discount', () => {
  for (const currency of ['EUR', 'USD', 'JPY'] as const) {
    for (let cents = 500; cents <= 50000; cents += 37) {
      for (const unit of [cents / 100, Math.ceil(cents / 100), Math.ceil(cents / 100) - 0.01]) {
        for (const difference of [-0.01, 0, 0.01, 5]) {
          const value = Math.round((unit + difference) * 100) / 100;
          const applied = { unitPrice: unit, coupon: coupon(value) };
          expect(price(applied, currency).isFree, `${unit} - ${value} ${currency}`).toBe(price(applied).isFree);
        }
      }
    }
  }
});
it('keeps the exact discount below the full price', () => {
  expect(price({ coupon: coupon(20) }, 'EUR')).toMatchObject({ isFree: false, totalMinor: 1839, discountAmount: 4.6 });
});
it.each(['EUR', 'USD', 'JPY'] as const)('keeps an amount to pay below a full percentage in %s', currency => {
  for (const unit of [2, 5.01, 20, 21.77]) for (const percent of [99, 99.5, 99.9]) {
    const applied = { unitPrice: unit, coupon: coupon(percent, 'percentage') };
    expect(price(applied).isFree).toBe(false);
    expect(price(applied, currency), `${unit} - ${percent}%`).toMatchObject({ isFree: false, minimumApplied: true });
  }
  expect(price({ unitPrice: 20, coupon: coupon(100, 'percentage') }, currency)).toMatchObject({ isFree: true, totalMinor: 0 });
});
