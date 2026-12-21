import type Stripe from 'stripe';

/**
 * Single place that turns Stripe Adaptive Pricing off for Stripe-rendered
 * Checkout Sessions (embedded and Stripe-hosted pages).
 *
 * Without an explicit `false`, Stripe applies the account default (on for
 * accounts that enabled it), so a foreign buyer sees a converted price with a
 * 2-4% markup while Sellf's mail and invoice stay in the product currency.
 * `ui_mode: 'elements'` sessions are left alone: Adaptive Pricing there needs a
 * client-side opt-in that Sellf never performs.
 * Stripe rejects `adaptive_pricing` together with Managed Payments, so a
 * Managed Payments session must not pass through here.
 */
type AdaptivePricingSessionConfig = {
  ui_mode?: Stripe.Checkout.SessionCreateParams.UiMode;
  adaptive_pricing?: Stripe.Checkout.SessionCreateParams.AdaptivePricing;
};

export function applyAdaptivePricingOff(sessionConfig: AdaptivePricingSessionConfig): void {
  if (sessionConfig.ui_mode === 'elements') return;
  sessionConfig.adaptive_pricing = { enabled: false };
}
