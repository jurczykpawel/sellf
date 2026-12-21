/**
 * Client options for a Settings check against Stripe (webhook state of an env key): give up after 15 s and
 * do not retry. The SDK retries a connection that failed twice by default, so a shop with no network waited
 * about 46 s instead of 15 s.
 */
export const STRIPE_PANEL_CHECK_OPTIONS = { timeout: 15_000, maxNetworkRetries: 0 } as const;
