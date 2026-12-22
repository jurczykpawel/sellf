/** Prices in the buyer currency. The server and the product page both price with these functions.
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import { fromMinorUnits, toMinorUnits } from '@/lib/currency/minor-units';
import { convertMinimum, convertPrice } from '@/lib/fx/prices';
import { allocateCouponDiscount } from '@/lib/pricing/coupon-allocation';
import { isSalePriceActive } from '@/lib/services/omnibus';
import type { CouponPricingInput } from '@/lib/pricing/coupon-allocation';
import type { OrderBumpWithProduct } from '@/types/order-bump';

export interface BuyerQuote {
  /** Product currency. */
  base: string;
  currency: string;
  /** Applied rate: one base unit in the buyer currency. */
  rate: number;
  rounding: boolean;
}

/** Saved only after the buyer picks a currency; holds the bare currency code. */
export const BUYER_CURRENCY_COOKIE = 'sellf_currency';

/** Events, subscriptions, managed and free products are sold only in the product currency. */
export function canConvert(product: {
  price: number; allow_custom_price?: boolean | null; event_mode?: boolean | null; product_type?: string | null; sales_mode?: string | null;
}): boolean {
  return !product.event_mode && product.product_type !== 'subscription' && product.sales_mode !== 'managed'
    && (product.price > 0 || !!product.allow_custom_price);
}

export interface BuyerCart {
  id: string;
  /** Unit price in the product currency. */
  price: number;
  quantity: number;
  bumps: { id: string; price: number }[];
}

export function buyerPrice(amount: number, quote: BuyerQuote, rounding = true): number {
  return fromMinorUnits(convertPrice(
    toMinorUnits(amount, quote.base), quote.base, quote.currency, quote.rate, rounding && quote.rounding), quote.currency);
}

/** A fixed discount is converted exactly. It covers the cart only when it does so in the product currency. */
export function buyerCoupon<T extends CouponPricingInput>(coupon: T, quote: BuyerQuote, cart?: BuyerCart): T {
  if (coupon.discount_type === 'percentage') return coupon;
  if (coupon.discount_type === 'set_price') return { ...coupon, discount_value: buyerPrice(coupon.discount_value, quote) };
  const discount_value = buyerPrice(coupon.discount_value, quote, false);
  if (!cart) return { ...coupon, discount_value };
  const eligible = (applied: T, currency: string, price: (amount: number) => number) => allocateCouponDiscount({
    currency, coupon: applied, baseProductId: cart.id, applyMinimumFloor: false,
    items: [{ kind: 'base', id: cart.id, quantity: cart.quantity, price: price(cart.price) * cart.quantity },
      ...cart.bumps.map(bump => ({ kind: 'bump' as const, id: bump.id, price: price(bump.price) }))],
  }).items.filter(item => item.eligible);
  const total = eligible({ ...coupon, discount_value }, quote.currency, amount => buyerPrice(amount, quote))
    .reduce((sum, item) => sum + toMinorUnits(item.originalPrice, quote.currency), 0);
  if (!total) return { ...coupon, discount_value };
  const covered = eligible(coupon, quote.base, amount => amount).every(item => item.finalPrice === 0);
  const minor = covered ? total : Math.min(toMinorUnits(discount_value, quote.currency), total - 1);
  return { ...coupon, discount_value: fromMinorUnits(minor, quote.currency) };
}

/** Lowest custom amount, rounded up so that it never undercuts the product minimum. */
export function buyerMinimum(amount: number, quote: BuyerQuote): number {
  return fromMinorUnits(convertMinimum(toMinorUnits(amount, quote.base), quote.base, quote.currency, quote.rate), quote.currency);
}

/** Endings may lift a reduced price above the regular one; the regular price then follows it instead of showing a false discount. */
function pair(regular: number, reduced: number, quote: BuyerQuote): [number, number] {
  const now = buyerPrice(reduced, quote);
  return [reduced <= regular ? Math.max(buyerPrice(regular, quote), now) : buyerPrice(regular, quote), now];
}

/** Catalog prices of a product or bundle component in the buyer currency. */
export function buyerProduct<T extends {
  price: number; sale_price?: number | null; custom_price_min?: number | null; custom_price_presets?: number[] | null; currency?: string;
  sale_price_until?: string | null; sale_quantity_limit?: number | null; sale_quantity_sold?: number | null;
}>(product: T, quote: BuyerQuote | null): T {
  if (!quote) return product;
  // An ended sale leaves the regular price alone: it is the one charged.
  const [price, sale] = isSalePriceActive(product.sale_price ?? null, product.sale_price_until ?? null, product.sale_quantity_limit, product.sale_quantity_sold)
    ? pair(product.price, product.sale_price!, quote)
    : [buyerPrice(product.price, quote), product.sale_price && buyerPrice(product.sale_price, quote)];
  return {
    ...product, price, sale_price: sale,
    ...(product.currency === undefined ? {} : { currency: quote.currency }),
    custom_price_min: product.custom_price_min == null ? product.custom_price_min : buyerMinimum(product.custom_price_min, quote),
    ...(product.custom_price_presets ? { custom_price_presets: product.custom_price_presets.map(amount => buyerPrice(amount, quote)) } : {}),
  };
}

export function buyerBumps(bumps: OrderBumpWithProduct[], quote: BuyerQuote | null): OrderBumpWithProduct[] {
  if (!quote) return bumps;
  return bumps.map(bump => {
    const [original_price, bump_price] = pair(bump.original_price, bump.bump_price, quote);
    return { ...bump, original_price, bump_price, bump_currency: quote.currency };
  });
}
