import { headers } from 'next/headers';
import { createPlatformClient } from '@/lib/supabase/admin';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { extractTrustedClientIp, rateLimitSource } from '@/lib/security/client-ip';

/**
 * Rate Limiting with automatic backend selection
 *
 * Backend priority:
 * 1. Upstash Redis (if UPSTASH_REDIS_REST_URL is set) - fastest, ~1-5ms
 * 2. Supabase Database RPC (fallback) - slower, ~10-50ms
 *
 * To enable Upstash, add env vars:
 * - UPSTASH_REDIS_REST_URL
 * - UPSTASH_REDIS_REST_TOKEN
 */

// Lazy-loaded Upstash client
let upstashRatelimit: { ratelimiters: Map<string, Ratelimit>; redis: Redis } | null = null;

function getUpstashClient() {
  if (upstashRatelimit) return upstashRatelimit;

  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
    return null;
  }

  upstashRatelimit = {
    redis: Redis.fromEnv(),
    ratelimiters: new Map(),
  };

  return upstashRatelimit;
}

/**
 * Get a unique identifier for rate limiting.
 *
 * Only trusts x-forwarded-for / x-real-ip when TRUSTED_PROXY=true (the app
 * runs behind a known reverse proxy). Production refuses to boot without it
 * (assertTrustedProxyConfig), so the request-header fingerprint below is a
 * development fallback, not a production identifier.
 */
export async function getRateLimitIdentifier(userId?: string): Promise<string> {
  if (userId) {
    return `user:${userId}`;
  }

  const headersList = await headers();

  const trustedIp = extractTrustedClientIp(headersList);
  if (trustedIp) return `ip:${rateLimitSource(trustedIp)}`;

  const ua = headersList.get('user-agent') || '';
  const lang = headersList.get('accept-language') || '';
  const accept = headersList.get('accept') || '';
  const fingerprint = simpleHash(`${ua}|${lang}|${accept}`);
  return `fp:${fingerprint}`;
}

/** Simple non-crypto hash for fingerprinting (FNV-1a) */
function simpleHash(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = (hash * 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/**
 * Check rate limit using Upstash Redis
 */
async function checkRateLimitUpstash(
  actionType: string,
  maxRequests: number,
  windowMinutes: number,
  identifier: string
): Promise<RateLimitSlot> {
  const upstash = getUpstashClient();
  if (!upstash) return { allowed: true, retryAfterSeconds: 0 };

  const key = `${actionType}:${maxRequests}:${windowMinutes}`;

  if (!upstash.ratelimiters.has(key)) {
    upstash.ratelimiters.set(key, new Ratelimit({
      redis: upstash.redis,
      limiter: Ratelimit.slidingWindow(maxRequests, `${windowMinutes} m`),
      prefix: `ratelimit:${actionType}`,
    }));
  }

  const { success, reset, reason } = await upstash.ratelimiters.get(key)!.limit(identifier);
  // A timed-out check answers success without counting: the database counts it instead.
  if (reason === 'timeout') return checkRateLimitDatabase(actionType, maxRequests, windowMinutes, identifier);
  return { allowed: success, retryAfterSeconds: Math.max(1, Math.ceil((reset - Date.now()) / 1000)) };
}

/**
 * Check rate limit using Supabase Database
 */
async function checkRateLimitDatabase(
  actionType: string,
  maxRequests: number,
  windowMinutes: number,
  identifier: string
): Promise<RateLimitSlot> {
  const supabase = createPlatformClient();

  const { data: rateLimitOk, error } = await supabase.rpc('check_application_rate_limit', {
    identifier_param: identifier,
    action_type_param: actionType,
    max_requests: maxRequests,
    window_minutes: windowMinutes,
  });

  // check_application_rate_limit counts in epoch-aligned windows: the next one starts at the boundary.
  const windowSeconds = windowMinutes * 60;
  const retryAfterSeconds = Math.max(1, windowSeconds - (Math.floor(Date.now() / 1000) % windowSeconds));
  if (error) {
    console.error('Rate limit check error:', error);
    return { allowed: false, retryAfterSeconds };
  }

  return { allowed: !!rateLimitOk, retryAfterSeconds };
}

export interface RateLimitSlot {
  allowed: boolean;
  /** Seconds until the window admits this caller again (for Retry-After). */
  retryAfterSeconds: number;
}

/**
 * Take one slot of a limit for the caller (user ID when authenticated, otherwise the request fingerprint).
 *
 * @param actionType - Type of action being performed
 * @param maxRequests - Maximum requests allowed
 * @param windowMinutes - Time window in minutes
 * @param userId - Optional user ID (if authenticated)
 */
export async function takeRateLimitSlot(
  actionType: string,
  maxRequests: number,
  windowMinutes: number,
  userId?: string
): Promise<RateLimitSlot> {
  // Skip rate limiting in development and test mode
  // Unless RATE_LIMIT_TEST_MODE is enabled (for running rate limit tests)
  const isTestMode = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if (isTestMode && process.env.RATE_LIMIT_TEST_MODE !== 'true') {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const identifier = await getRateLimitIdentifier(userId);
  return takeSlot(actionType, maxRequests, windowMinutes, identifier);
}

/** Requests with no client address (`fp:` identifiers) together: this many times the per-caller limit. */
const NO_ADDRESS_FACTOR = 20;

async function takeSlot(actionType: string, maxRequests: number, windowMinutes: number, identifier: string): Promise<RateLimitSlot> {
  try {
    // Use Upstash if configured, otherwise the database
    const check = getUpstashClient() ? checkRateLimitUpstash : checkRateLimitDatabase;
    const slot = await check(actionType, maxRequests, windowMinutes, identifier);
    // A fingerprint is made of headers the caller chooses, so production also bounds them all together.
    if (!slot.allowed || !identifier.startsWith('fp:') || process.env.NODE_ENV !== 'production') return slot;
    return await check(actionType, maxRequests * NO_ADDRESS_FACTOR, windowMinutes, 'no-address');
  } catch (error) {
    console.error('Rate limit check exception:', error);
    return { allowed: false, retryAfterSeconds: windowMinutes * 60 };
  }
}

/** Check if action is rate limited: true if allowed, false if rate limited (see takeRateLimitSlot). */
export async function checkRateLimit(
  actionType: string,
  maxRequests: number,
  windowMinutes: number,
  userId?: string
): Promise<boolean> {
  return (await takeRateLimitSlot(actionType, maxRequests, windowMinutes, userId)).allowed;
}

/** Whether `identifier` has an attempt left in the current window; takes none. */
export async function hasRateLimitSlot(actionType: string, maxRequests: number, windowMinutes: number, identifier: string): Promise<boolean> {
  const isTestMode = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if (isTestMode && process.env.RATE_LIMIT_TEST_MODE !== 'true') return true;
  if (getUpstashClient()) {
    const limiter = new Ratelimit({ redis: getUpstashClient()!.redis, limiter: Ratelimit.slidingWindow(maxRequests, `${windowMinutes} m`), prefix: `ratelimit:${actionType}` });
    // getRemaining has no timeout of its own: after the 5 s that .limit() waits, the database answers.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = await Promise.race([
      limiter.getRemaining(identifier),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 5000); }),
    ]).finally(() => clearTimeout(timer));
    if (answer) return answer.remaining > 0;
  }
  const windowSeconds = windowMinutes * 60;
  const windowStart = new Date(Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds * 1000).toISOString();
  const { data, error } = await createPlatformClient().from('application_rate_limits').select('call_count')
    .eq('identifier', identifier).eq('action_type', actionType).eq('window_start', windowStart).maybeSingle();
  if (error) console.error('Rate limit read error:', error);
  return !error && (data?.call_count ?? 0) < maxRequests;
}

export async function checkRateLimitForIdentifier(
  actionType: string,
  maxRequests: number,
  windowMinutes: number,
  identifier: string
): Promise<boolean> {
  const isTestMode = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if (isTestMode && process.env.RATE_LIMIT_TEST_MODE !== 'true') {
    return true;
  }

  return (await takeSlot(actionType, maxRequests, windowMinutes, identifier)).allowed;
}

/**
 * Standard rate limiting configurations
 */
export const RATE_LIMITS = {
  CHECKOUT_CREATION: {
    maxRequests: 5,
    windowMinutes: 15,
    actionType: 'checkout_creation',
  },
  CHECKOUT_CREATION_ANONYMOUS: {
    maxRequests: 10,
    windowMinutes: 15,
    actionType: 'checkout_creation',
  },
  EMAIL_VERIFICATION: {
    maxRequests: 3,
    windowMinutes: 60,
    actionType: 'email_verification',
  },
  PASSWORD_RESET: {
    maxRequests: 3,
    windowMinutes: 60,
    actionType: 'password_reset',
  },
  // ADMIN DESTRUCTIVE OPERATIONS
  ADMIN_REFUND: {
    maxRequests: 10,
    windowMinutes: 60,
    actionType: 'admin_refund',
  },
  // Refunds an admin makes in the panel (owner decision 15.12.2026); API v1 keeps ADMIN_REFUND.
  PANEL_REFUND: {
    maxRequests: 50,
    windowMinutes: 60,
    actionType: 'panel_refund',
  },
  ADMIN_DELETE: {
    maxRequests: 20,
    windowMinutes: 60,
    actionType: 'admin_delete',
  },
  // ADMIN HEAVY QUERIES
  ADMIN_EXPORT: {
    maxRequests: 5,
    windowMinutes: 60,
    actionType: 'admin_export',
  },
  ADMIN_ANALYTICS: {
    maxRequests: 30,
    windowMinutes: 5,
    actionType: 'admin_analytics',
  },
  ADMIN_BULK_READ: {
    maxRequests: 50,
    windowMinutes: 5,
    actionType: 'admin_bulk_read',
  },
  // ADMIN COUPON OPERATIONS
  ADMIN_COUPON_CREATE: {
    maxRequests: 20,
    windowMinutes: 60,
    actionType: 'admin_coupon_create',
  },
  // Admin rechecks a saved Stripe key: each check makes ~13 read calls to Stripe.
  STRIPE_KEY_RECHECK: {
    maxRequests: 10,
    windowMinutes: 10,
    actionType: 'stripe_key_recheck',
  },
  // WEBHOOK ENDPOINTS
  STRIPE_WEBHOOK: {
    maxRequests: 100,
    windowMinutes: 1,
    actionType: 'stripe_webhook',
  },
  // Unpaid "pay what you want" subscriptions a guest opens, per network. Each amount change opens one.
  GUEST_SUBSCRIPTION: {
    maxRequests: 30,
    windowMinutes: 60,
    actionType: 'guest_subscription',
  },
  // Customer self-service: cancel/resume their own subscription. Each call hits Stripe.
  // Tight to prevent flapping; legitimate users only need a couple of clicks.
  SUBSCRIPTION_MUTATION: {
    maxRequests: 10,
    windowMinutes: 5,
    actionType: 'subscription_mutation',
  },
  // Customer self-service read of their own subscriptions. Roomy enough
  // for normal client polling but bounded so a misbehaving client (or
  // hijacked-cookie attacker) cannot spam the DB read path.
  SUBSCRIPTION_READ: {
    maxRequests: 60,
    windowMinutes: 1,
    actionType: 'subscription_read',
  },
} as const;
