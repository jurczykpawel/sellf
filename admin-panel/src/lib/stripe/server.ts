// lib/stripe/server.ts
// Secure Stripe server configuration for Next.js Server Actions and API routes

import Stripe from 'stripe';
import { getDecryptedStripeKeyInternal, getDecryptedWebhookSecretInternal } from '@/lib/stripe/internal-config';
import { STRIPE_API_VERSION } from '@/lib/constants';
import type { StripeMode } from '@/types/stripe-config';

let stripe: Stripe | null = null;
let stripeInitPromise: Promise<Stripe> | null = null;
let stripeInitTimestamp = 0;

/** Max age of the cached Stripe instance: a key changed in another app process is picked up within this window. */
const STRIPE_CACHE_TTL_MS = 60 * 1000;

/**
 * Mode of a Stripe key by its prefix (rk_/sk_ + test_/live_): the one rule for every mode decision.
 * A stripe_configurations row has the mode of its key (database CHECK stripe_configurations_mode_matches_key).
 */
export function stripeKeyMode(key: string): StripeMode | null {
  const match = /^(?:sk|rk)_(test|live)_/.exec(key);
  return match ? (match[1] as StripeMode) : null;
}

/**
 * The running Stripe mode: every read and write of a stripe_configurations row uses this mode.
 * STRIPE_SECRET_KEY decides it by its prefix (NODE_ENV=production doesn't mean live Stripe: test
 * servers run production builds with test keys). Without an env key the build decides.
 */
export function getStripeMode(): StripeMode {
  const envKey = process.env.STRIPE_SECRET_KEY;
  if (envKey) return stripeKeyMode(envKey) ?? 'test';
  return process.env.NODE_ENV === 'production' ? 'live' : 'test';
}

/**
 * Get Stripe instance with automatic configuration.
 *
 * Two equal configuration methods:
 * 1. Database config (encrypted Restricted API Keys via Settings wizard) - easier for non-technical users
 * 2. .env config (STRIPE_SECRET_KEY) - preferred by developers, Docker deployments, CI/CD
 *
 * Both methods are fully supported and equal. Choose what works best for your deployment.
 *
 * Only for use in server-side code (Server Actions, API routes)
 *
 * @returns Promise<Stripe> - Initialized Stripe instance
 * @throws {Error} if Stripe is not configured
 */
export const getStripeServer = async (): Promise<Stripe> => {
  // Invalidate stale cache (e.g. after key rotation)
  const stale = stripe && (Date.now() - stripeInitTimestamp) >= STRIPE_CACHE_TTL_MS ? stripe : null;
  if (stale) {
    stripe = null;
    stripeInitPromise = null;
  }

  // Return cached instance if available
  if (stripe) return stripe;

  // Return existing initialization promise if in progress
  if (stripeInitPromise) return stripeInitPromise;

  // Create new initialization promise
  stripeInitPromise = (async () => {
    const mode = getStripeMode();

    // Priority 1: Try database configuration
    let databaseFailed = false;
    try {
      const dbKey = await getDecryptedStripeKeyInternal(mode, () => { databaseFailed = true; });
      if (dbKey) {
        console.log(`[Stripe] Using database configuration (${mode} mode)`);
        stripe = new Stripe(dbKey, {
          apiVersion: STRIPE_API_VERSION,
          typescript: true,
          timeout: 15_000,
        });
        stripeInitTimestamp = Date.now();
        return stripe;
      }
    } catch (error) {
      console.warn('[Stripe] Failed to retrieve database configuration:', error);
      // Continue to fallback
    }

    // A refresh that cannot read the database keeps the running key; the next request tries again.
    if (databaseFailed && stale) {
      stripe = stale;
      return stripe;
    }

    // Priority 2: .env configuration (alternative method)
    const envKey = process.env.STRIPE_SECRET_KEY;
    if (envKey) {
      if (!stripeKeyMode(envKey)) {
        throw new Error('STRIPE_SECRET_KEY must start with sk_test_, sk_live_, rk_test_ or rk_live_');
      }
      console.log(`[Stripe] Using .env configuration (${mode} mode)`);
      stripe = new Stripe(envKey, {
        apiVersion: STRIPE_API_VERSION,
        typescript: true,
        timeout: 15_000,
      });
      stripeInitTimestamp = Date.now();
      return stripe;
    }

    if (databaseFailed) throw new Error('The Stripe configuration could not be read from the database');

    // No configuration found
    throw new Error(
      'Stripe is not configured. Please configure Stripe via Settings or set STRIPE_SECRET_KEY in .env'
    );
  })().catch((error: unknown) => {
    // The next request starts over instead of getting this failure again.
    stripeInitPromise = null;
    throw error;
  });

  return stripeInitPromise;
};

/**
 * Invalidate the cached Stripe instance immediately.
 * Call after saving new Stripe API keys in Settings.
 */
export function invalidateStripeCache(): void {
  stripe = null;
  stripeInitPromise = null;
  stripeInitTimestamp = 0;
}

/**
 * Verify webhook signature for security
 */
export const verifyWebhookSignature = async (
  body: string | Buffer,
  signature: string
): Promise<Stripe.Event> => {
  // Priority 1: DB-stored secret (set via Settings → Integrations or auto-registered webhook)
  let webhookSecret = await getDecryptedWebhookSecretInternal(getStripeMode()) ?? undefined;

  // Priority 2: env var fallback
  if (!webhookSecret) {
    webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  }

  if (!webhookSecret) {
    throw new Error(
      'Webhook secret not configured. Set STRIPE_WEBHOOK_SECRET or register the webhook via Settings.'
    );
  }

  const stripeInstance = await getStripeServer();
  return stripeInstance.webhooks.constructEvent(body, signature, webhookSecret);
};
