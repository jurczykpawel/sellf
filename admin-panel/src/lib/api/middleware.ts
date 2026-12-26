/**
 * API Middleware for /api/v1/*
 *
 * Provides authentication, authorization, and common utilities
 * for the public API endpoints.
 *
 * Supports TWO authentication methods:
 * 1. Session/JWT (for frontend admin panel)
 * 2. API Key (for external integrations, MCP server)
 *
 * CSRF Protection:
 * - API Key auth: immune to CSRF (custom Authorization header cannot be set by forms/links)
 * - Session/JWT auth: protected by SameSite=Lax cookies + strict CORS origin checks
 *   in Next.js middleware. Browsers block cross-origin credentialed requests unless
 *   CORS allows the origin, and SameSite prevents cookie attachment from foreign sites.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient, createPlatformClient } from '@/lib/supabase/admin';
import {
  errorResponse,
  ErrorCodes,
  ErrorHttpStatus,
} from './types';
import {
  parseApiKeyFromHeader,
  hashApiKey,
  hasScope,
  ApiScope,
  ALL_SCOPES,
} from './api-keys';
import { ApiAuthError, ApiValidationError, ApiPayloadTooLargeError } from './errors';
import { readBodyWithByteLimit, DEFAULT_MAX_BODY_BYTES } from './body-limit';
import { checkRateLimitForIdentifier } from '@/lib/rate-limiting';
import { extractTrustedClientIp, rateLimitSource } from '@/lib/security/client-ip';
import { isSessionWriteAllowed } from '@/lib/security/session-write-guard';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';

/**
 * Check rate limit for API key using distributed backend (Upstash Redis or Supabase DB)
 * Returns true if request is allowed, false if rate limited
 */
async function checkApiKeyRateLimit(keyId: string, limitPerMinute: number): Promise<boolean> {
  // Counted for the key, not for the address it calls from.
  return checkRateLimitForIdentifier(`api_key:${keyId}`, limitPerMinute, 1, `key:${keyId}`);
}

// Auth method used
export type AuthMethod = 'session' | 'api_key';

// Auth result for session-based auth
export interface SessionAuthResult {
  method: 'session';
  supabase: SupabaseClient;
  admin: {
    userId: string;
    adminId: string;
    email: string;
  };
  scopes: string[];
}

// Auth result for API key auth
export interface ApiKeyAuthResult {
  method: 'api_key';
  supabase: SupabaseClient; // Admin client (seller-scoped if seller API key)
  admin: {
    userId: string;
    adminId: string;
    email: string | null;
  };
  apiKey: {
    id: string;
    name: string;
    scopes: string[];
    rateLimitPerMinute: number;
  };
  scopes: string[];
}

export type AuthResult = SessionAuthResult | ApiKeyAuthResult;

/**
 * CORS headers for API v1 endpoints
 */
export function getApiCorsHeaders(origin: string | null): Record<string, string> {
  const siteUrl = getCanonicalOriginOrNull();

  const isAllowed = origin && (
    origin === siteUrl ||
    (process.env.NODE_ENV === 'development' && (
      origin.startsWith('http://localhost:') ||
      origin.startsWith('http://127.0.0.1:')
    ))
  );

  const headers: Record<string, string> = {
    // CORS
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
    // Security hardening — prevent caching of sensitive API responses
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Pragma': 'no-cache',
    // Defense-in-depth headers
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };

  // Only set Access-Control-Allow-Origin when we have a valid origin to reflect.
  // Omitting the header (instead of 'null' or '*') cleanly blocks the request
  // per CORS spec — browser won't expose the response to JS.
  if (isAllowed) {
    headers['Access-Control-Allow-Origin'] = origin;
  } else if (siteUrl) {
    headers['Access-Control-Allow-Origin'] = siteUrl;
  }
  // If no siteUrl configured and origin not allowed: omit header entirely → CORS blocked

  return headers;
}

/**
 * Handle CORS preflight requests
 */
export function handleCorsPreFlight(request: NextRequest): NextResponse {
  const origin = request.headers.get('origin');
  return new NextResponse(null, {
    status: 200,
    headers: getApiCorsHeaders(origin),
  });
}

/**
 * Create JSON response with CORS headers
 */
export function jsonResponse<T>(
  data: T,
  request: NextRequest,
  status: number = 200
): NextResponse {
  const origin = request.headers.get('origin');
  return NextResponse.json(data, {
    status,
    headers: getApiCorsHeaders(origin),
  });
}

/**
 * Create 204 No Content response (for DELETE operations)
 */
export function noContentResponse(request: NextRequest): NextResponse {
  const origin = request.headers.get('origin');
  return new NextResponse(null, {
    status: 204,
    headers: getApiCorsHeaders(origin),
  });
}

/**
 * Create error response with appropriate status code
 */
export function apiError(
  request: NextRequest,
  code: keyof typeof ErrorCodes,
  message: string,
  details?: Record<string, string[]>
): NextResponse {
  const errorCode = ErrorCodes[code];
  const status = ErrorHttpStatus[errorCode];
  return jsonResponse(errorResponse(errorCode, message, details), request, status);
}

/**
 * Authenticate via session (JWT/cookies).
 * Checks admin_users table for platform admin access.
 * Returns 'not_admin' for a signed-in user without admin rights (answered 403, not 401).
 */
async function authenticateViaSession(): Promise<SessionAuthResult | 'not_admin' | null> {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user || !user.email) {
      return null;
    }

    // Check platform admin first
    const { data: adminRecord } = await supabase
      .from('admin_users')
      .select('id')
      .eq('user_id', user.id)
      .single();

    if (adminRecord) {
      return {
        method: 'session',
        supabase: createAdminClient() as unknown as SupabaseClient,
        admin: {
          userId: user.id,
          adminId: adminRecord.id,
          email: user.email,
        },
        scopes: [...ALL_SCOPES],
      };
    }

    return 'not_admin';
  } catch (error) {
    console.error('[authenticateViaSession] Unexpected error:', error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Authenticate via API key
 */
/**
 * Short-lived negative cache for hashes the DB has already classified as invalid.
 * Trims a class of repeat misuse (misconfigured client retrying, naive replay)
 * without touching the database for every retry. Bounded to keep memory safe.
 */
const INVALID_KEY_CACHE_TTL_MS = 5 * 60_000;
const INVALID_KEY_CACHE_MAX_SIZE = 5_000;
const invalidKeyCache = new Map<string, { expiresAt: number; reason: string }>();

function evictIfFull() {
  if (invalidKeyCache.size < INVALID_KEY_CACHE_MAX_SIZE) return;
  const now = Date.now();
  for (const [k, v] of invalidKeyCache) {
    if (v.expiresAt <= now) invalidKeyCache.delete(k);
  }
  if (invalidKeyCache.size >= INVALID_KEY_CACHE_MAX_SIZE) {
    // Last resort: drop oldest insertion (Map iteration order = insertion order).
    const firstKey = invalidKeyCache.keys().next().value;
    if (firstKey !== undefined) invalidKeyCache.delete(firstKey);
  }
}

function rememberInvalidKey(keyHash: string, reason: string) {
  evictIfFull();
  invalidKeyCache.set(keyHash, {
    expiresAt: Date.now() + INVALID_KEY_CACHE_TTL_MS,
    reason,
  });
}

function recallInvalidKey(keyHash: string): string | null {
  const entry = invalidKeyCache.get(keyHash);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    invalidKeyCache.delete(keyHash);
    return null;
  }
  return entry.reason;
}

/** Test-only helper. Do not call from application code. */
export function _resetApiKeyAuthCacheForTests() {
  invalidKeyCache.clear();
}

/** Any credential header counts, even a malformed one: such a caller is answered 401, not 403. */
function hasApiKeyCredential(request: NextRequest): boolean {
  return request.headers.has('authorization') || request.headers.has('x-api-key');
}

async function authenticateViaApiKey(request: NextRequest): Promise<Omit<ApiKeyAuthResult, 'supabase'> | null> {
  // Check for API key in Authorization header or X-API-Key header
  const apiKey = parseApiKeyFromHeader(request.headers.get('authorization')) || request.headers.get('x-api-key');

  if (!apiKey) {
    return null;
  }

  // No trusted IP → use one global bucket; per-UA is attacker-shardable.
  const trustedIp = extractTrustedClientIp(request.headers);
  const verifyIdentifier = trustedIp ? `ip:${rateLimitSource(trustedIp)}` : 'global:unknown-source';
  const verifyAttemptCap = trustedIp ? 60 : 600;
  const verifyAttemptAllowed = await checkRateLimitForIdentifier(
    'api_key_verify',
    verifyAttemptCap,
    1,
    verifyIdentifier,
  );
  if (!verifyAttemptAllowed) {
    throw new ApiAuthError(
      'RATE_LIMITED',
      'Too many API key verification attempts. Try again in a minute.'
    );
  }

  const keyHash = hashApiKey(apiKey);

  const cachedReason = recallInvalidKey(keyHash);
  if (cachedReason) {
    throw new ApiAuthError('INVALID_TOKEN', cachedReason);
  }

  // Use platform client for public-schema operations (api_keys, admin_users, verify_api_key)
  const platformClient = createPlatformClient();

  // Retry transient PostgREST upstream errors — they're gateway hiccups, not auth failures.
  type VerifyRow = {
    key_id: string;
    admin_user_id: string;
    scopes: unknown;
    rate_limit_per_minute: number;
    is_valid: boolean;
    rejection_reason: string | null;
  };
  let verifyResult: VerifyRow[] | null = null;
  let verifyError: { message: string; code?: string } | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await platformClient.rpc('verify_api_key', { p_key_hash: keyHash });
    verifyResult = res.data as VerifyRow[] | null;
    verifyError = res.error;
    if (!verifyError) break;
    const isTransientGatewayError =
      verifyError.message.includes('upstream') ||
      verifyError.message.includes('upstream server') ||
      (verifyError as { code?: string }).code === 'PGRST002';
    if (!isTransientGatewayError) break;
    if (attempt < 3) await new Promise((r) => setTimeout(r, 50 * attempt));
  }

  if (verifyError) {
    console.error('Error verifying API key:', verifyError);
    return null;
  }

  if (!verifyResult || verifyResult.length === 0) {
    rememberInvalidKey(keyHash, 'Invalid API key');
    return null;
  }

  const keyData = verifyResult[0];

  if (!keyData.is_valid) {
    const reason = keyData.rejection_reason || 'Invalid API key';
    rememberInvalidKey(keyHash, reason);
    throw new ApiAuthError('INVALID_TOKEN', reason);
  }

  // Get key owner details
  const { data: adminUser, error: adminError } = await platformClient
    .from('admin_users')
    .select('id, user_id')
    .eq('id', keyData.admin_user_id)
    .single();

  if (adminError || !adminUser) {
    throw new ApiAuthError('FORBIDDEN', 'API key owner not found');
  }
  const ownerId = adminUser.id;
  const ownerUserId = adminUser.user_id;

  // Get the key name for logging
  const { data: keyInfo } = await platformClient
    .from('api_keys')
    .select('name')
    .eq('id', keyData.key_id)
    .single();

  // last_used_ip is inet — string 'unknown' triggers 22P02 silent fail.
  const clientIp = extractTrustedClientIp(request.headers);

  await platformClient
    .from('api_keys')
    .update({ last_used_ip: clientIp ?? null })
    .eq('id', keyData.key_id);

  // Cast scopes from Json to string[]
  const scopes = Array.isArray(keyData.scopes) ? keyData.scopes as string[] : [];

  return {
    method: 'api_key',
    admin: {
      userId: ownerUserId,
      adminId: ownerId,
      email: null,
    },
    apiKey: {
      id: keyData.key_id,
      name: keyInfo?.name || 'Unknown',
      scopes,
      rateLimitPerMinute: keyData.rate_limit_per_minute || 60,
    },
    scopes,
  };
}

/**
 * Main authentication function
 *
 * Tries session auth first (for frontend), then API key auth (for external).
 * Use `requiredScopes` to enforce specific permissions.
 */
export async function authenticate(
  request: NextRequest,
  requiredScopes?: ApiScope[]
): Promise<AuthResult> {
  // Try session auth first
  const sessionAuth = await authenticateViaSession();
  if (sessionAuth === 'not_admin' && !hasApiKeyCredential(request)) {
    throw new ApiAuthError('FORBIDDEN', 'Admin access required');
  }
  if (sessionAuth && sessionAuth !== 'not_admin') {
    // Cookie auth relies on SameSite + CORS, which don't stop a same-site
    // sibling origin from riding the session on a state-changing request.
    // API-key/bearer callers below are unaffected — a custom Authorization
    // header can't be attached by a form post.
    if (!isSessionWriteAllowed(request)) {
      throw new ApiAuthError('FORBIDDEN', 'Request origin or content type not allowed');
    }

    // Session admins receive the full scope snapshot
    if (requiredScopes && requiredScopes.length > 0) {
      for (const scope of requiredScopes) {
        if (!hasScope(sessionAuth.scopes, scope)) {
          throw new ApiAuthError('FORBIDDEN', `Missing required permission: ${scope}`);
        }
      }
    }
    return sessionAuth;
  }

  const apiKeyAuth = await authenticateApiKeyPrincipal(request, requiredScopes);
  return { ...apiKeyAuth, supabase: createAdminClient() as unknown as SupabaseClient };
}

/** Verify key identity and permissions without obtaining a mutation data client. */
export async function authenticateApiKeyPrincipal(
  request: NextRequest,
  requiredScopes?: ApiScope[]
): Promise<Omit<ApiKeyAuthResult, 'supabase'>> {
  const apiKeyAuth = await authenticateViaApiKey(request);
  if (apiKeyAuth) {
    // Check rate limit for API key
    const rateLimitAllowed = await checkApiKeyRateLimit(
      apiKeyAuth.apiKey.id,
      apiKeyAuth.apiKey.rateLimitPerMinute
    );
    if (!rateLimitAllowed) {
      throw new ApiAuthError(
        'RATE_LIMITED',
        `Rate limit exceeded. Maximum ${apiKeyAuth.apiKey.rateLimitPerMinute} requests per minute.`
      );
    }

    // Check required scopes for API key
    if (requiredScopes && requiredScopes.length > 0) {
      for (const scope of requiredScopes) {
        if (!hasScope(apiKeyAuth.scopes, scope)) {
          throw new ApiAuthError(
            'FORBIDDEN',
            `Missing required permission: ${scope}`
          );
        }
      }
    }
    return apiKeyAuth;
  }

  // No valid auth found
  throw new ApiAuthError('UNAUTHORIZED', 'Authentication required');
}

/**
 * Backwards-compatible function for existing endpoints
 * @deprecated Use `authenticate()` with scopes instead
 */
export async function authenticateAdmin(request: NextRequest): Promise<AuthResult> {
  return authenticate(request);
}

/**
 * Authenticate and require platform admin.
 * Non-admins get 403 Forbidden.
 */
export async function authenticatePlatformAdmin(
  request: NextRequest,
  requiredScopes?: ApiScope[]
): Promise<AuthResult> {
  return authenticate(request, requiredScopes);
}

/**
 * Check if auth result has required scope
 */
export function requireScope(auth: AuthResult, scope: ApiScope): void {
  if (!hasScope(auth.scopes, scope)) {
    throw new ApiAuthError('FORBIDDEN', `Missing required permission: ${scope}`);
  }
}

export { ApiAuthError, ApiValidationError, ApiPayloadTooLargeError };

/**
 * Handle errors in API routes
 */
export function handleApiError(error: unknown, request: NextRequest): NextResponse {
  // Handle known auth errors
  if (error instanceof ApiAuthError) {
    return apiError(request, error.code, error.message);
  }

  // Handle validation errors
  if (error instanceof ApiValidationError) {
    return apiError(request, 'VALIDATION_ERROR', error.message, error.details);
  }

  // Handle oversized bodies (actual bytes read, not just a declared Content-Length)
  if (error instanceof ApiPayloadTooLargeError) {
    return apiError(request, 'PAYLOAD_TOO_LARGE', error.message);
  }

  // Handle legacy error format from requireAdminApi
  if (error instanceof Error) {
    if (error.message === 'Unauthorized') {
      return apiError(request, 'UNAUTHORIZED', 'Authentication required');
    }
    if (error.message === 'Forbidden') {
      return apiError(request, 'FORBIDDEN', 'Admin access required');
    }
  }

  // Log unexpected errors — extract safe properties only to prevent log injection
  const safeMessage = error instanceof Error ? error.message : 'Unknown error';
  const safeName = error instanceof Error ? error.name : typeof error;
  console.error('[handleApiError]', safeName, safeMessage);

  return apiError(request, 'INTERNAL_ERROR', 'An unexpected error occurred');
}

/**
 * Wrapper for API route handlers with authentication and scope checking
 */
export function withAuth<T>(
  handler: (request: NextRequest, auth: AuthResult) => Promise<NextResponse<T>>,
  requiredScopes?: ApiScope[]
) {
  return async (request: NextRequest): Promise<NextResponse> => {
    try {
      const auth = await authenticate(request, requiredScopes);
      return await handler(request, auth);
    } catch (error) {
      return handleApiError(error, request);
    }
  };
}

/**
 * Parse the request body as a JSON object (every API v1 body is one).
 * A number, array, string or null is refused instead of reading as "no fields", which a route
 * would take as the operation on the whole thing (W403: `1000` refunded the whole payment).
 * `allowEmpty`: an empty body reads as `{}` (only for routes that document it).
 *
 * Byte-capped via the shared `readBodyWithByteLimit` (see `./body-limit`) so
 * a chunked request with no declared Content-Length is still bounded.
 */
export async function parseJsonBody<T>(request: NextRequest, options: { allowEmpty?: boolean } = {}): Promise<T> {
  // Byte-limit read is awaited outside the try below on purpose — its
  // ApiPayloadTooLargeError must propagate as-is, not get relabeled as
  // "Invalid JSON".
  const text = await readBodyWithByteLimit(request, DEFAULT_MAX_BODY_BYTES);
  if (options.allowEmpty && text.trim() === '') return {} as T;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiValidationError('Invalid JSON in request body');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiValidationError('Request body must be a JSON object');
  }
  return body as T;
}
