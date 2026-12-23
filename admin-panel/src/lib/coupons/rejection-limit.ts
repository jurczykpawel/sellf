/**
 * Throttle of coupon checks on every route that takes a code. Only rejected codes spend a budget:
 * a valid code re-checked on every page load never locks a buyer out (W148-11). Five rejections per
 * code and client; the checkout also allows 30 rejections an hour across codes. A spent budget
 * answers before the code is checked.
 *
 * @see src/app/api/coupons/verify/route.ts
 * @see src/app/api/create-payment-intent/route.ts
 */
import { checkRateLimitForIdentifier, getRateLimitIdentifier, hasRateLimitSlot } from '@/lib/rate-limiting';
import { normalizeCouponCode } from '@/lib/coupons/normalize-code';

export const COUPON_REJECTED_CODE = 'COUPON_REJECTED';
/** The one answer for a rejected code: it never says why. */
export const COUPON_REJECTED_MESSAGE = 'Coupon code is no longer valid. Please remove it and try again.';

type Budget = [action: string, max: number, windowMinutes: number, identifier: string];

async function budgets(code: string, checkout: boolean): Promise<Budget[]> {
  const source = await getRateLimitIdentifier();
  const perCode: Budget = ['coupon_verify_code', 5, 60, `code:${normalizeCouponCode(code)}:${source}`];
  return checkout ? [perCode, ['coupon_checkout_rejected', 30, 60, source]] : [perCode];
}

/** True when this client has no attempt left for `code`. */
export async function couponBudgetSpent(code: string, { checkout = false } = {}): Promise<boolean> {
  for (const budget of await budgets(code, checkout)) if (!await hasRateLimitSlot(...budget)) return true;
  return false;
}

/** Records one rejected attempt on `code`; false when this client spent its budget for it. */
export async function recordRejectedCouponAttempt(code: string, { checkout = false } = {}): Promise<boolean> {
  let allowed = true;
  for (const budget of await budgets(code, checkout)) allowed = await checkRateLimitForIdentifier(...budget) && allowed;
  return allowed;
}
