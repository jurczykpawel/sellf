import { canReadBuyers } from '@/lib/api/api-keys';

/** A one-time-offer coupon is made for one buyer: these fields name them and their order. */
export function couponForCaller<T extends { is_oto_coupon: boolean }>(coupon: T, scopes: string[]): T {
  if (!coupon.is_oto_coupon || canReadBuyers(scopes)) return coupon;
  return { ...coupon, name: null, allowed_emails: null, source_transaction_id: null };
}
