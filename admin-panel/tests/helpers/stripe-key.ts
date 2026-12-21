/** Opt-in guard of the tests that call the Stripe sandbox. */
export function isStripeTestKey(key: string | undefined): boolean {
  // Real keys are letters and digits after the prefix; the .env.example placeholder is not.
  return /^sk_test_[A-Za-z0-9]+$/.test(key ?? '');
}
