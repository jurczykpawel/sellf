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
const coupons = [null, ['percentage', 10], ['percentage', 50], ['percentage', 99], ['percentage', 99.9], ['percentage', 100],
  ['fixed', 20], ['fixed', 129.99], ['set_price', 49.99]] as const;
const sales = [{ sale_price: null }, { sale_price: 24.99 }, { sale_price: 19 },
  { sale_price: 19, sale_price_until: '2020-01-01T00:00:00Z' }, { sale_price: 19, sale_quantity_limit: 5, sale_quantity_sold: 5 }];
const taxes = [{ tax_mode: 'local', tax: {} }, ...['local', 'stripe_tax'].map(tax_mode =>
  ({ tax_mode, tax: { vat_exempt: false, price_includes_vat: false, vat_rate: 23 } }))] as const;

function compare(quote: typeof quotes.EUR, fields: object, offer: typeof coupons[number], extras: OrderBumpWithProduct[],
  quantity: number, custom: number | undefined, { tax_mode, tax }: typeof taxes[number]) {
  const product = { ...base, ...tax, ...fields, allow_custom_price: custom !== undefined, custom_price_min: null };
  const coupon = offer && { id: 'c', code: 'C', discount_type: offer[0], discount_value: offer[1] };
  const unitPrice = getEffectiveUnitPrice(product);
  const server = priceCheckoutOrder({ uiMode: 'elements', product, unitPrice, quantity, customAmount: custom, coupon,
    bumps: extras.map(item => ({ product: { ...base, ...tax, id: item.bump_product_id }, price: item.bump_price, orderBumpId: 'b', accessDuration: null })),
    checkoutConfig: { tax_mode }, fx: { currency: quote.currency, rounding: true, saved: false,
      quote: { fx_rate: quote.rate, fx_rate_mid: 1, fx_margin_bps: 0, fx_source: 'ecb', fx_rate_at: '' } } } as unknown as CheckoutOrderInput);
  if (!server.ok) { expect(custom && quote.currency === 'JPY', server.error).toBe(true); return; }
  const shown = buyerProduct(product, quote);
  const vat = tax as { vat_rate?: number; vat_exempt?: boolean; price_includes_vat?: boolean };
  const page = calculatePricing({ baseProductId: 'main', productPrice: getEffectiveUnitPrice(shown) * quantity, quantity,
    productCurrency: shown.currency, taxMode: tax_mode, productVatRate: vat.vat_rate, vatExempt: vat.vat_exempt ?? true,
    priceIncludesVat: vat.price_includes_vat ?? true, customAmount: custom,
    bumps: buyerBumps(extras, quote).map(item => ({ id: item.bump_product_id, price: item.bump_price, selected: true,
      vatRate: vat.vat_rate, vatExempt: vat.vat_exempt ?? true, priceIncludesVat: vat.price_includes_vat ?? true })),
    coupon: coupon && buyerCoupon(coupon, quote, custom ? undefined : { id: 'main', price: unitPrice, quantity,
      bumps: extras.map(item => ({ id: item.bump_product_id, price: item.bump_price })) }) });
  const amounts = checkoutAmounts(server);
  const label = JSON.stringify([quote.currency, fields, offer, extras.length, quantity, custom, tax_mode, tax]);
  expect(toMinorUnits(page.totalPayable, quote.currency), label).toBe(amounts.amount);
  expect(toMinorUnits(page.discountAmount, quote.currency), label).toBe(amounts.discount);
  expect(page.isFreeWithCoupon, label).toBe(server.isFree);
}

it('shows exactly what the server charges', { timeout: 120000 }, () => {
  for (const quote of Object.values(quotes)) for (const price of [99.99, 129.9, 100, 87.4, 119.99, 30, 29.99, 39.99, 19.99])
    for (const sale of sales) for (const offer of coupons) for (const extras of [[], [bump]]) for (const quantity of [1, 3])
      for (const custom of quantity === 1 ? [undefined, 25] : [undefined]) for (const tax of taxes)
        compare(quote, { price, ...sale }, offer, extras, quantity, custom, tax);
});
it.each([{ sale_price_until: '2020-01-01T00:00:00Z' }, { sale_quantity_limit: 5, sale_quantity_sold: 5 }])(
  'shows the regular price the server charges after a sale ends: %o', ended => {
    const product = { ...base, price: 129.9, sale_price: 129, ...ended };
    const shown = getEffectiveUnitPrice(buyerProduct(product, quotes.EUR));
    expect(shown).toBe(29.85);
    compare(quotes.EUR, { price: 129.9, sale_price: 129, ...ended }, null, [], 1, undefined, taxes[0]);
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
