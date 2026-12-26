/**
 * Shared types for the magic-link gateway. Safe for client-component import
 * (no server-only code here).
 */

export const MAGIC_LINK_FLOWS = ['login', 'free_product', 'post_checkout'] as const;
export type MagicLinkFlow = (typeof MAGIC_LINK_FLOWS)[number];

/**
 * A paid order a post-payment link may name instead of an address: a Checkout Session or PaymentIntent
 * id, in the same shape the payment status page accepts (the server verifies it before any send).
 */
export const PAYMENT_REF_PATTERN = /^(cs|pi)_[a-zA-Z0-9_]{1,255}$/;

export type MagicLinkErrorCode =
  | 'demo_mode'
  | 'invalid_request'
  | 'captcha_failed'
  | 'invalid_email'
  | 'rate_limited'
  | 'address_rate_limited'
  | 'send_failed'
  /** A new free-product request while the shop is down for maintenance. */
  | 'maintenance';

/** `fieldErrors` maps a rejected custom checkout field to its error code (@see lib/validations/custom-checkout-fields.ts). */
/** `queued`: the auth mailer refused a purchase mail and cron will retry it (@see magic-link/retry.ts). */
/** `deferred`: the post-payment link waits for its purchase to be stored; the retry worker checks every ~20 s and sends it once stored. */
/** `grantRequestId`: the free-product request the delivered link carries (server use, never in a response). */
export type MagicLinkResult = { ok: true; skipped?: true; deferred?: true; grantRequestId?: string } | { ok: false; code: MagicLinkErrorCode; fieldErrors?: Record<string, string>; retryAfterSeconds?: number; queued?: true; deliveryUnknown?: true };
