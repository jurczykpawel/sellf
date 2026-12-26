/** The id of a Stripe Checkout Session or PaymentIntent, as the payment return URL carries it. */
export function isStripeReference(value: unknown): value is string {
  return typeof value === 'string' && /^(cs_(test|live)_|pi_)[a-zA-Z0-9]+$/.test(value);
}
