/** The amount on screen equals the session amount for every price, add-on, coupon and custom amount. */
import { expect, it } from 'vitest';
import { calculatePricing } from '@/hooks/usePricing';
import { toMinorUnits } from '@/lib/currency/minor-units';
import { buyerBumps, buyerCoupon, buyerProduct } from '@/lib/fx/buyer';
import { checkoutAmounts, priceCheckoutOrder, validateCheckoutAmount } from '@/lib/orders/checkout-order';
import { validateCustomAmount } from '@/lib/payment/custom-amount';
import { getEffectiveUnitPrice } from '@/lib/services/omnibus';
import type { CheckoutOrderInput } from '@/lib/orders/checkout-order';
import type { OrderBumpWithProduct } from '@/types/order-bump';

const base = { id: 'main', slug: 'main', name: 'Main', currency: 'PLN', price: 99.99, vat_exempt: true, price_includes_vat: true };
const bump = { bump_product_id: 'extra', bump_price: 30, original_price: 49.99, bump_currency: 'PLN' } as OrderBumpWithProduct;
const quotes = { EUR: { base: 'PLN', currency: 'EUR', rate: 0.2298162, rounding: true }, JPY: { base: 'PLN', currency: 'JPY', rate: 38.25, rounding: true } };
const coupons = [null, ['percentage', 10], ['fixed', 20], ['fixed', 129.99], ['set_price', 49.99]] as const;

it('shows exactly what the server charges', () => {
  for (const quote of Object.values(quotes)) for (const price of [99.99, 100, 87.4, 119.99, 30, 29.99, 39.99, 19.99])
    for (const sale of [null, 24.99, 19]) for (const offer of coupons) for (const extras of [[], [bump]]) for (const custom of [undefined, 25]) {
      const product = { ...base, price, sale_price: sale, allow_custom_price: custom !== undefined, custom_price_min: null };
      const coupon = offer && { id: 'c', code: 'C', discount_type: offer[0], discount_value: offer[1] };
      const unitPrice = getEffectiveUnitPrice(product);
      const server = priceCheckoutOrder({ uiMode: 'elements', product, unitPrice, quantity: 1, customAmount: custom, coupon,
        bumps: extras.map(item => ({ product: { ...base, id: item.bump_product_id }, price: item.bump_price, orderBumpId: 'b', accessDuration: null })),
        checkoutConfig: { tax_mode: 'local' }, fx: { currency: quote.currency, rounding: true, saved: false,
          quote: { fx_rate: quote.rate, fx_rate_mid: 1, fx_margin_bps: 0, fx_source: 'ecb', fx_rate_at: '' } } } as unknown as CheckoutOrderInput);
      if (!server.ok) { expect(custom && quote.currency === 'JPY', server.error).toBe(true); continue; }
      const shown = buyerProduct(product, quote);
      const page = calculatePricing({ baseProductId: 'main', productPrice: getEffectiveUnitPrice(shown), productCurrency: shown.currency,
        vatExempt: true, priceIncludesVat: true, customAmount: custom,
        bumps: buyerBumps(extras, quote).map(item => ({ id: item.bump_product_id, price: item.bump_price, selected: true })),
        coupon: coupon && buyerCoupon(coupon, quote, custom ? undefined : { id: 'main', price: unitPrice, quantity: 1,
          bumps: extras.map(item => ({ id: item.bump_product_id, price: item.bump_price })) }) });
      const amounts = checkoutAmounts(server);
      expect(toMinorUnits(page.totalPayable, quote.currency), JSON.stringify([quote.currency, price, sale, offer, extras.length, custom])).toBe(amounts.amount);
      expect(toMinorUnits(page.discountAmount, quote.currency)).toBe(amounts.discount);
      expect(page.isFreeWithCoupon).toBe(server.isFree);
    }
});
it('never shows a regular price below the reduced one', () => {
  expect(buyerProduct({ ...base, price: 99.5, sale_price: 99 }, quotes.EUR)).toMatchObject({ price: 23, sale_price: 23 });
  expect(buyerProduct({ ...base, price: 119.99, sale_price: 99.99 }, quotes.EUR)).toMatchObject({ price: 27.99, sale_price: 22.99, currency: 'EUR' });
});
it('accepts the shown custom minimum and refuses one unit less', () => {
  const product = { ...base, allow_custom_price: true, custom_price_min: 30 };
  for (const quote of Object.values(quotes)) {
    const min = buyerProduct(product, quote).custom_price_min!;
    const fx = { currency: quote.currency, rounding: true, saved: false, quote: { fx_rate: quote.rate } } as never;
    expect(validateCheckoutAmount(min, product, fx).ok).toBe(true);
    expect(validateCustomAmount(min - (quote.currency === 'JPY' ? 1 : 0.01), buyerProduct(product, quote)).ok).toBe(false);
  }
});
