/**
 * API Integration Test Setup
 *
 * These tests run against a live server (dev or test).
 * Before running: npm run dev (in another terminal)
 *
 * Environment variables:
 * - TEST_API_URL: Base URL (default: http://localhost:3777)
 * - TEST_API_KEY: API key for authentication (created in beforeAll)
 */

import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { createHash, randomBytes } from 'crypto';
import { ALL_SCOPES } from '@/lib/api/scope-constants';
import { deleteBundleItemsFor } from '../helpers/db-cleanup';

// Test configuration
export const API_URL = process.env.TEST_API_URL || 'http://localhost:3777';

// Supabase client for test setup (using service role for admin operations)
const supabase = createClient(
  process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '',
  process.env.SUPABASE_SERVICE_ROLE_KEY || ''
);

// Test API key storage
let testApiKey: string | null = null;
let testApiKeyId: string | null = null;
let testAdminUserId: string | null = null;

/**
 * Generate API key (matching @/lib/api/api-keys.ts format)
 */
function generateApiKey() {
  const prefix = 'sf_test_';
  const randomPart = randomBytes(32).toString('hex');
  const plaintext = `${prefix}${randomPart}`;
  const hash = createHash('sha256').update(plaintext).digest('hex');

  return {
    plaintext,
    prefix: plaintext.substring(0, 12),
    hash,
  };
}

// Store both the auth user ID and the admin_users.id separately
let testAuthUserId: string | null = null;

/**
 * Get or create a test admin user
 * Returns the admin_users.id (not auth.users.id)
 */
async function getTestAdminUser(): Promise<string> {
  if (testAdminUserId) return testAdminUserId;

  // Retry up to 3× because supabase.auth.admin.createUser occasionally
  // returns "Database error creating new user" under load — almost always
  // a transient GoTrue/Postgres race that succeeds on the next attempt.
  let userData: Awaited<ReturnType<typeof supabase.auth.admin.createUser>>['data'] | null = null;
  let lastErr: { message: string } | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const testEmail = `vitest-api-admin-${Date.now()}-${attempt}@example.com`;
    const { data, error } = await supabase.auth.admin.createUser({
      email: testEmail,
      password: 'TestPassword123!',
      email_confirm: true,
    });
    if (!error && data?.user) {
      userData = data;
      break;
    }
    lastErr = error ?? { message: 'unknown' };
    await new Promise((r) => setTimeout(r, 150 * attempt));
  }
  if (!userData) {
    throw new Error(`Failed to create test admin user after 3 attempts: ${lastErr?.message}`);
  }

  testAuthUserId = userData.user!.id;

  // Make user an admin and get the admin_users.id
  const { data: adminData, error: adminError } = await supabase
    .from('admin_users')
    .insert({ user_id: testAuthUserId })
    .select('id')
    .single();

  if (adminError) {
    // Maybe it already exists - try to fetch it
    if (adminError.code === '23505') {
      const { data: existing } = await supabase
        .from('admin_users')
        .select('id')
        .eq('user_id', testAuthUserId)
        .single();

      if (existing) {
        testAdminUserId = existing.id;
        return existing.id;
      }
    }
    throw new Error(`Failed to make user admin: ${adminError.message}`);
  }

  testAdminUserId = adminData.id;
  return adminData.id;
}

/**
 * Create a test API key with full access
 */
export async function createTestApiKey(): Promise<string> {
  if (testApiKey) return testApiKey;

  // Shared key from global-setup.ts via env (forks inherit). Fallback path for one-off scripts.
  const inherited = process.env.TEST_API_KEY_PLAINTEXT;
  if (inherited) {
    testApiKey = inherited;
    testApiKeyId = process.env.TEST_API_KEY_ID ?? null;
    testAdminUserId = process.env.TEST_ADMIN_USER_ID ?? null;
    testAuthUserId = process.env.TEST_AUTH_USER_ID ?? null;
    return testApiKey;
  }

  // Ensure we have an admin user
  const adminUserId = await getTestAdminUser();

  // Generate the API key
  const keyData = generateApiKey();

  // Insert into database
  const { data, error } = await supabase
    .from('api_keys')
    .insert({
      name: `vitest-key-${Date.now()}`,
      key_prefix: keyData.prefix,
      key_hash: keyData.hash,
      admin_user_id: adminUserId,
      // Snapshot the full scope set explicitly — '*' is never persisted
      // post-refactor; hasScope() doesn't interpret it at request time.
      scopes: [...ALL_SCOPES],
      rate_limit_per_minute: 1000,
      is_active: true,
    })
    .select('id')
    .single();

  if (error) {
    throw new Error(`Failed to create test API key: ${error.message}`);
  }

  testApiKey = keyData.plaintext;
  testApiKeyId = data.id;
  return testApiKey;
}

// No-op — real cleanup runs once in globalTeardown (global-setup.ts).
export async function deleteTestApiKey(): Promise<void> {}

export async function _globalCleanupTestApiKey(): Promise<void> {
  if (testApiKeyId) {
    await supabase.from('api_keys').delete().eq('id', testApiKeyId);
    testApiKey = null;
    testApiKeyId = null;
  }
  if (testAdminUserId) {
    await supabase.from('admin_users').delete().eq('id', testAdminUserId);
    testAdminUserId = null;
  }
  if (testAuthUserId) {
    // audit_log FK has no cascade — wipe first or deleteUser silently fails.
    await supabase.from('audit_log').delete().eq('user_id', testAuthUserId);
    await supabase.auth.admin.deleteUser(testAuthUserId);
    testAuthUserId = null;
  }
}

/**
 * Make authenticated API request
 */
export async function apiRequest<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<{ status: number; data: T; headers: Headers }> {
  const apiKey = await createTestApiKey();

  const url = `${API_URL}${path}`;
  const headers = new Headers(options.headers);
  headers.set('X-API-Key', apiKey);
  headers.set('Content-Type', 'application/json');

  const response = await fetch(url, {
    ...options,
    headers,
  });

  const data = await response.json().catch(() => ({}));

  return {
    status: response.status,
    data: data as T,
    headers: response.headers,
  };
}

/**
 * GET request helper
 */
export function get<T = unknown>(path: string) {
  return apiRequest<T>(path, { method: 'GET' });
}

/**
 * POST request helper
 */
export function post<T = unknown>(path: string, body: unknown) {
  return apiRequest<T>(path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

let adminCookies: Promise<string> | undefined;

/** Session-only operations use the same admin fixture as the API key suite. */
export async function requestAsAdmin<T = unknown>(method: 'GET' | 'POST', path: string, body?: unknown) {
  adminCookies ??= (async () => {
    await createTestApiKey();
    const { data, error } = await supabase.auth.admin.getUserById(testAuthUserId!);
    if (error || !data.user.email) throw error ?? new Error('Admin fixture unavailable');
    let cookies: Array<{ name: string; value: string }> = [];
    const client = createServerClient(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      cookies: { getAll: () => cookies, setAll: values => { cookies = values; } },
    });
    const signedIn = await client.auth.signInWithPassword({ email: data.user.email, password: 'TestPassword123!' });
    if (signedIn.error) throw signedIn.error;
    return cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  })();
  const response = await fetch(`${API_URL}${path}`, {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: { 'Content-Type': 'application/json', Cookie: await adminCookies, Origin: API_URL },
  });
  return { status: response.status, data: await response.json() as T, headers: response.headers };
}

export function postAsAdmin<T = unknown>(path: string, body: unknown) {
  return requestAsAdmin<T>('POST', path, body);
}

/** An extra key of the shared admin limited to `scopes`; delete it with `deleteScopedApiKey`. */
export async function createScopedApiKey(scopes: string[]): Promise<{ id: string; plaintext: string }> {
  await createTestApiKey();
  const key = generateApiKey();
  const { data, error } = await supabase.from('api_keys').insert({
    name: `vitest-scoped-${Date.now()}`, key_prefix: key.prefix, key_hash: key.hash,
    admin_user_id: testAdminUserId, scopes, rate_limit_per_minute: 1000, is_active: true,
  }).select('id').single();
  if (error) throw new Error(`Failed to create scoped API key: ${error.message}`);
  return { id: data.id, plaintext: key.plaintext };
}

export async function deleteScopedApiKey(id: string): Promise<void> {
  await supabase.from('api_keys').delete().eq('id', id);
}

export async function getWithKey<T = unknown>(path: string, apiKey: string) {
  const response = await fetch(`${API_URL}${path}`, { headers: { 'X-API-Key': apiKey } });
  return { status: response.status, data: await response.json() as T };
}

/**
 * PATCH request helper
 */
export function patch<T = unknown>(path: string, body: unknown) {
  return apiRequest<T>(path, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

/**
 * PUT request helper
 */
export function put<T = unknown>(path: string, body: unknown) {
  return apiRequest<T>(path, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

/**
 * DELETE request helper
 */
export function del<T = unknown>(path: string) {
  return apiRequest<T>(path, { method: 'DELETE' });
}

/**
 * Test data factory
 */
export const testData = {
  product: (overrides = {}) => ({
    name: `Test Product ${Date.now()}`,
    slug: `test-product-${Date.now()}`,
    price: 99.99,
    currency: 'PLN',
    description: 'Test product description',
    is_active: true,
    ...overrides,
  }),

  coupon: (overrides = {}) => ({
    code: `TEST${Date.now()}`,
    discount_type: 'percentage' as const,
    discount_value: 10,
    is_active: true,
    ...overrides,
  }),

  webhook: (overrides = {}) => ({
    url: 'https://webhook.site/test-endpoint',
    events: ['payment.completed'],
    is_active: true,
    ...overrides,
  }),
};

/**
 * Cleanup helper - delete created resources
 *
 * `del()` resolves normally even on a non-2xx response (it's a thin fetch wrapper,
 * not a throwing client), so a plain `Promise.allSettled` over the raw calls treats
 * a 409/500 delete failure as "fulfilled" and silently leaves the row behind. Every
 * delete below is checked against its actual HTTP status; an unexpected one is
 * logged loudly instead of swallowed. A 404 is tolerated (the test already deleted
 * the resource itself).
 */
export async function cleanup(resources: {
  products?: string[];
  coupons?: string[];
  webhooks?: string[];
  payments?: string[];
  tags?: string[];
  userAccess?: Array<{ userId: string; accessId: string }>;
}) {
  const calls: Array<{ label: string; promise: Promise<{ status: number }> }> = [];

  if (resources.tags?.length) {
    const { error } = await supabase.from('tags').delete().in('id', resources.tags);
    if (error) console.error('[test-cleanup] tags', error);
  }

  if (resources.products?.length) {
    // A product that is a bundle's component is still referenced by `bundle_items`
    // (ON DELETE RESTRICT) if the bundle itself hasn't been deleted yet — the v1
    // DELETE route does not clear that link, so the delete below would 409. Clear it
    // directly so cleanup doesn't depend on delete ordering/timing between a bundle
    // and its component.
    await deleteBundleItemsFor(supabase, resources.products);

    // A product with orders is archived by the first DELETE; remove it permanently.
    resources.products.forEach((id) => {
      calls.push({
        label: `product ${id}`,
        promise: del(`/api/v1/products/${id}`).then((first) =>
          first.status === 200 ? del(`/api/v1/products/${id}?permanent=true`) : first),
      });
    });
  }

  if (resources.coupons?.length) {
    resources.coupons.forEach((id) => {
      calls.push({ label: `coupon ${id}`, promise: del(`/api/v1/coupons/${id}`) });
    });
  }

  if (resources.webhooks?.length) {
    resources.webhooks.forEach((id) => {
      calls.push({ label: `webhook ${id}`, promise: del(`/api/v1/webhooks/${id}`) });
    });
  }

  if (resources.userAccess?.length) {
    resources.userAccess.forEach(({ userId, accessId }) => {
      calls.push({
        label: `user access ${userId}/${accessId}`,
        promise: del(`/api/v1/users/${userId}/access/${accessId}`),
      });
    });
  }

  const results = await Promise.allSettled(calls.map((c) => c.promise));
  const failures: string[] = [];
  results.forEach((result, i) => {
    const { label } = calls[i];
    if (result.status === 'rejected') {
      failures.push(`${label}: ${result.reason}`);
    } else if (result.value.status !== 204 && result.value.status !== 404) {
      failures.push(`${label}: unexpected status ${result.value.status}`);
    }
  });
  if (failures.length > 0) {
    throw new Error(`cleanup failed for:\n${failures.join('\n')}`);
  }
}

/**
 * Direct Supabase access for test setup (service role operations)
 */
export { supabase };
export const supabaseAdmin = () => supabase;
