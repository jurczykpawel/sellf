import type { RenewalOffer } from '@/lib/orders/renewal-checkout';

export function renewalQuote(offer: RenewalOffer) {
  return { shown_unit_price: offer.unit_price, currency: offer.currency,
    shown_days: offer.duration_days, access_version: offer.access_version };
}

/** Short form for renewal buttons and the seller's example. */
export function renewalPrice(amount: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 0 }).format(amount);
}
