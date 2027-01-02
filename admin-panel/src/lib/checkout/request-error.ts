/** Code of a cart change refused while another one updates the same session (HTTP 409); retry. */
export const CHECKOUT_UPDATE_IN_PROGRESS = 'CHECKOUT_UPDATE_IN_PROGRESS';

/** The session was closed, e.g. by a newer checkout of the same account (HTTP 409); the page offers a new one. */
export const CHECKOUT_EXPIRED = { error: 'Checkout session has expired', code: 'checkout_session_expired' };

export const CHECKOUT_PAYMENT_ACTION = 'CHECKOUT_PAYMENT_ACTION';
export const CHECKOUT_PAYMENT_PENDING = 'CHECKOUT_PAYMENT_PENDING';
export const CHECKOUT_PAYMENT_PAID = 'CHECKOUT_PAYMENT_PAID';

/**
 * Buyer-facing message for a failed checkout request. Server texts are English, so a
 * 5xx always falls back to the localized message and known error codes use their
 * localized text (W146 B6: a buyer saw "Failed to create payment intent").
 */
export function getCheckoutRequestError(
  status: number,
  message: string | undefined,
  fallback: string,
  rateLimit: string,
  known?: { code?: string; messages: Record<string, string> },
): string {
  if (status === 429) return rateLimit;
  if (known?.code && known.messages[known.code]) return known.messages[known.code];
  if (status >= 500) return fallback;
  return message || fallback;
}
