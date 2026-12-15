/**
 * API Integration Tests: Users — Per-Role Access Control
 *
 * Tests that /api/v1/users endpoint correctly handles 2 roles:
 * - platform_admin: sees all users
 * - regular user: gets 403 (signed in, not admin)
 *
 * Run: bun run test:api (requires dev server + supabase running)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'crypto';

const API_URL = process.env.TEST_API_URL || 'http://localhost:3777';
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!SERVICE_ROLE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY required');

// Shared admin from global-setup.ts (process.env) — avoids extra createUser race.
const SHARED_ADMIN_PASSWORD = 'TestPassword123!';

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

// ===== Helpers =====

async function apiGet(path: string, apiKey: string) {
  const response = await fetch(`${API_URL}${path}`, {
    method: 'GET',
    headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

async function apiPost(path: string, body: unknown, apiKey: string) {
  const response = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

// ===== Test state =====

// Platform admin is the SHARED admin from global-setup.ts (reused across
// all test files). We never create or delete it here — that's the
// global setup's job.
let platformAdminUserId: string;
let platformAdminApiKey: string;

let regularUserId: string;
let regularKeyPlaintext: string; // This key should NOT work (user is not admin)

// Buyer user with product access
let buyerMainUserId: string;
let buyerMainProductId: string;

describe('Users API v1 — Per-Role Access Control', () => {
  beforeAll(async () => {
    const rnd = Math.random().toString(36).substring(7);

    // ===== Platform admin — reuse shared key from global-setup =====
    platformAdminUserId = process.env.TEST_AUTH_USER_ID!;
    platformAdminApiKey = process.env.TEST_API_KEY_PLAINTEXT!;
    if (!platformAdminUserId || !platformAdminApiKey) {
      throw new Error(
        'Shared admin not initialized — global-setup.ts must run before this suite'
      );
    }

    // ===== Regular user (NOT admin) =====
    const { data: { user: regUser } } = await supabase.auth.admin.createUser({
      email: `rbac-regular-${rnd}@example.com`,
      password: 'password123',
      email_confirm: true,
    });
    regularUserId = regUser!.id;
    // No admin_users entry — just a regular user
    // Can't create a valid API key for them (no admin_user_id)
    regularKeyPlaintext = 'sf_test_' + randomBytes(32).toString('hex');

    // ===== Create buyer + access =====
    const { data: { user: buyerMain } } = await supabase.auth.admin.createUser({
      email: `rbac-buyer-main-${rnd}@example.com`,
      password: 'password123',
      email_confirm: true,
    });
    buyerMainUserId = buyerMain!.id;

    // Get a product
    // Create our own product so we don't share state with other suites — a
    // seed/leftover product can disappear (CASCADE delete) or flip is_active
    // and quietly break this suite's access-list assertion.
    const { data: ourProduct, error: prodErr } = await supabase
      .schema('public' as never)
      .from('products')
      .insert({
        name: `rbac-test-product-${rnd}`,
        slug: `rbac-test-${rnd}`,
        price: 49.99,
        currency: 'USD',
        is_active: true,
      })
      .select('id')
      .single();
    if (prodErr) throw new Error(`Failed to create rbac product: ${prodErr.message}`);
    buyerMainProductId = ourProduct!.id;

    const { error: accessErr } = await supabase
      .from('user_product_access')
      .insert({ user_id: buyerMainUserId, product_id: buyerMainProductId });
    if (accessErr) throw new Error(`Failed to grant access: ${accessErr.message}`);
  });

  afterAll(async () => {
    // Cleanup access for the buyer we created (not for the shared admin)
    if (buyerMainUserId) {
      await supabase.from('user_product_access').delete().eq('user_id', buyerMainUserId);
    }

    // Cleanup audit_log for our auth users (audit_log_user_id_fkey has no
    // cascade — deleteUser would 500 silently otherwise).
    const ourUserIds = [regularUserId, buyerMainUserId].filter(Boolean);
    if (ourUserIds.length > 0) {
      await supabase.from('audit_log').delete().in('user_id', ourUserIds);
    }

    // Delete auth users we created (NOT the shared platform admin —
    // global-setup teardown handles that).
    for (const uid of ourUserIds) {
      await supabase.auth.admin.deleteUser(uid);
    }

    if (buyerMainProductId) {
      await supabase
        .schema('public' as never)
        .from('products')
        .delete()
        .eq('id', buyerMainProductId);
    }
  });

  // =========================================================================
  // Unauthenticated
  // =========================================================================

  describe('Unauthenticated', () => {
    it('GET /api/v1/users returns 401 without API key', async () => {
      const response = await fetch(`${API_URL}/api/v1/users`);
      expect(response.status).toBe(401);
    });

    it('GET /api/v1/users returns 401 with invalid API key', async () => {
      const { status } = await apiGet('/api/v1/users', 'sf_test_invalid000000000000000000000000000000000000000000000000000000000000');
      expect(status).toBe(401);
    });
  });

  // =========================================================================
  // Platform admin
  // =========================================================================

  describe('Platform admin', () => {
    it('can list users (200)', async () => {
      const { status, data } = await apiGet('/api/v1/users?limit=10', platformAdminApiKey);
      expect(status).toBe(200);
      expect(Array.isArray(data.data)).toBe(true);
      expect(data.pagination).toBeDefined();
    });

    it('sees buyer in user list @J118', async () => {
      const { status, data } = await apiGet('/api/v1/users?limit=100', platformAdminApiKey);
      expect(status).toBe(200);
      const userIds = data.data.map((u: { id: string }) => u.id);
      expect(userIds).toContain(buyerMainUserId);
    });

    it('can view specific user by ID', async () => {
      const { status, data } = await apiGet(`/api/v1/users/${buyerMainUserId}`, platformAdminApiKey);
      expect(status).toBe(200);
      expect(data.data.id).toBe(buyerMainUserId);
    });

    it('shows products for buyer who has access @J118', async () => {
      const { status, data } = await apiGet(`/api/v1/users/${buyerMainUserId}`, platformAdminApiKey);
      expect(status).toBe(200);
      expect(data.data.stats.total_products).toBeGreaterThan(0);
    });

    it('can grant access to product', async () => {
      // Create a temp user
      const { data: { user: tempUser } } = await supabase.auth.admin.createUser({
        email: `rbac-temp-grant-${Date.now()}@example.com`,
        password: 'password123',
        email_confirm: true,
      });

      try {
        const { status, data } = await apiPost(`/api/v1/users/${tempUser!.id}/access`, {
          product_id: buyerMainProductId,
        }, platformAdminApiKey);
        expect(status).toBe(201);
        expect(data.data.user_id).toBe(tempUser!.id);
      } finally {
        await supabase.from('user_product_access').delete().eq('user_id', tempUser!.id);
        await supabase.auth.admin.deleteUser(tempUser!.id);
      }
    });
  });

  // =========================================================================
  // Regular user (not admin) — should be fully blocked
  // =========================================================================

  describe('Regular user (no admin role)', () => {
    it('gets 401 — API key not associated with admin', async () => {
      // Regular user can't have a valid API key (api_keys requires admin_user_id)
      // So any request with a fake key returns 401
      const { status } = await apiGet('/api/v1/users', regularKeyPlaintext);
      expect(status).toBe(401);
    });
  });

  // =========================================================================
  // V1 API via SESSION auth (cookies) — same endpoints, different auth method
  // This is what the browser does. API key tests above verify API key auth.
  // =========================================================================

  describe('V1 via session auth (cookie) — platform admin', () => {
    const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
    let platformCookie: string;

    async function getCookie(email: string, password: string): Promise<string> {
      const anon = createClient(SUPABASE_URL, ANON_KEY);
      const { data } = await anon.auth.signInWithPassword({ email, password });
      if (!data.session) throw new Error(`Login failed for ${email}`);
      const val = 'base64-' + Buffer.from(JSON.stringify(data.session)).toString('base64url');
      return `sb-127-auth-token=${val}`;
    }

    async function sessionGet(path: string, cookie: string) {
      const response = await fetch(`${API_URL}${path}`, {
        headers: { Cookie: cookie },
      });
      const data = await response.json().catch(() => ({}));
      return { status: response.status, data };
    }

    beforeAll(async () => {
      // Shared admin already has SHARED_ADMIN_PASSWORD from global-setup —
      // no need to update.
      const email = (await supabase.auth.admin.getUserById(platformAdminUserId)).data.user!.email!;
      platformCookie = await getCookie(email, SHARED_ADMIN_PASSWORD);
    });

    it('can list users via session', async () => {
      const { status, data } = await sessionGet('/api/v1/users?limit=5', platformCookie);
      expect(status).toBe(200);
      expect(Array.isArray(data.data)).toBe(true);
      expect(data.data.length).toBeGreaterThan(0);
    });

    it('can view user detail via session', async () => {
      const { status, data } = await sessionGet(`/api/v1/users/${buyerMainUserId}`, platformCookie);
      expect(status).toBe(200);
      expect(data.data.id).toBe(buyerMainUserId);
      expect(data.data.stats).toBeDefined();
    });

    it('sees all auth.users (user_access_stats — LEFT JOIN)', async () => {
      const { status, data } = await sessionGet('/api/v1/users?limit=100', platformCookie);
      expect(status).toBe(200);
      // Platform admin uses user_access_stats which includes ALL auth.users
      const userIds = data.data.map((u: { id: string }) => u.id);
      expect(userIds).toContain(buyerMainUserId);
    });
  });

  describe('V1 via session auth (cookie) — regular user', () => {
    const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

    beforeAll(async () => {
      await supabase.auth.admin.updateUserById(regularUserId, { password: 'password123' });
    });

    it('gets 403 — signed in, not admin', async () => {
      const anon = createClient(SUPABASE_URL, ANON_KEY);
      const email = (await supabase.auth.admin.getUserById(regularUserId)).data.user!.email!;
      const { data } = await anon.auth.signInWithPassword({ email, password: 'password123' });
      const val = 'base64-' + Buffer.from(JSON.stringify(data.session)).toString('base64url');
      const cookie = `sb-127-auth-token=${val}`;

      const response = await fetch(`${API_URL}/api/v1/users?limit=5`, {
        headers: { Cookie: cookie },
      });
      // Identified by the session but without admin rights: 403, not 401 (that is for no or a wrong credential).
      expect(response.status).toBe(403);
      expect((await response.json()).error.code).toBe('FORBIDDEN');
    });
  });

  // =========================================================================
  // Legacy API: /api/users/[id]/profile — session (cookie) auth
  // =========================================================================

  describe('/api/users/[id]/profile', () => {
    // Session-based auth helper
    const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

    async function getCookie(email: string, password: string): Promise<string> {
      const anon = createClient(SUPABASE_URL, ANON_KEY);
      const { data } = await anon.auth.signInWithPassword({ email, password });
      if (!data.session) throw new Error(`Login failed for ${email}`);
      const val = 'base64-' + Buffer.from(JSON.stringify(data.session)).toString('base64url');
      return `sb-127-auth-token=${val}`;
    }

    async function sessionGet(path: string, cookie: string) {
      const response = await fetch(`${API_URL}${path}`, {
        headers: { Cookie: cookie },
      });
      const data = await response.json().catch(() => ({}));
      return { status: response.status, data };
    }

    let platformCookie: string;
    let regularCookie: string;

    beforeAll(async () => {
      // Regular user already created with password 'password123' in outer beforeAll.
      // Shared admin already has SHARED_ADMIN_PASSWORD from global-setup.
      const platformEmail = (await supabase.auth.admin.getUserById(platformAdminUserId)).data.user!.email!;
      const regularEmail = (await supabase.auth.admin.getUserById(regularUserId)).data.user!.email!;

      platformCookie = await getCookie(platformEmail, SHARED_ADMIN_PASSWORD);
      regularCookie = await getCookie(regularEmail, 'password123');
    });

    it('platform admin can view any user profile', async () => {
      const { status, data } = await sessionGet(`/api/users/${buyerMainUserId}/profile`, platformCookie);
      expect(status).toBe(200);
      expect(data.user.id).toBe(buyerMainUserId);
    });

    it('regular user can view own profile', async () => {
      const { status, data } = await sessionGet(`/api/users/${regularUserId}/profile`, regularCookie);
      expect(status).toBe(200);
      expect(data.user.id).toBe(regularUserId);
    });

    it('regular user CANNOT view other user profile', async () => {
      const { status } = await sessionGet(`/api/users/${buyerMainUserId}/profile`, regularCookie);
      expect(status).toBe(403); // API route rejects before SQL function
    });

    it('unauthenticated CANNOT view any profile', async () => {
      const response = await fetch(`${API_URL}/api/users/${buyerMainUserId}/profile`);
      expect(response.status).toBe(401);
    });
  });

  // =========================================================================
  // Legacy API: /api/users/[id]/access — session (cookie) auth
  // =========================================================================

  describe('/api/users/[id]/access', () => {
    let platformCookie: string;

    const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

    async function getCookie(email: string, password: string): Promise<string> {
      const anon = createClient(SUPABASE_URL, ANON_KEY);
      const { data } = await anon.auth.signInWithPassword({ email, password });
      if (!data.session) throw new Error(`Login failed for ${email}`);
      const val = 'base64-' + Buffer.from(JSON.stringify(data.session)).toString('base64url');
      return `sb-127-auth-token=${val}`;
    }

    async function sessionGet(path: string, cookie: string) {
      const response = await fetch(`${API_URL}${path}`, {
        headers: { Cookie: cookie },
      });
      const data = await response.json().catch(() => ({}));
      return { status: response.status, data };
    }

    beforeAll(async () => {
      const platformEmail = (await supabase.auth.admin.getUserById(platformAdminUserId)).data.user!.email!;
      platformCookie = await getCookie(platformEmail, SHARED_ADMIN_PASSWORD);
    });

    it('platform admin can list user access', async () => {
      const { status, data } = await sessionGet(`/api/users/${buyerMainUserId}/access`, platformCookie);
      expect(status).toBe(200);
      expect(data.access).toBeDefined();
      expect(Array.isArray(data.access)).toBe(true);
      expect(data.access.length).toBeGreaterThan(0);
    });

    it('unauthenticated CANNOT list user access', async () => {
      const response = await fetch(`${API_URL}/api/users/${buyerMainUserId}/access`);
      expect(response.status).toBe(401);
    });
  });
});
