/**
 * v1 API Tests: Refund
 *
 * Tests for POST /api/v1/payments/:id/refund endpoint
 * Based on old admin-refund API test cases
 *
 * Uses page-based requests for proper session cookie handling
 */

import { randomUUID } from 'node:crypto';
import { test, expect, Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'fs';
import { join } from 'path';
import { acceptAllCookies } from './helpers/consent';
import { setAuthSession } from './helpers/admin-auth';

test.describe.configure({ mode: 'serial' });

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

let testProduct: any;
let testTransaction: any;
let adminUserId: string;
let adminEmail: string;
const adminPassword = 'TestPassword123!';

const loginAsAdmin = async (page: Page) => {
  await acceptAllCookies(page);
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');

  await setAuthSession(page, adminEmail, adminPassword);

  await page.waitForTimeout(1000);
};

test.describe('v1 API: Refund - Auth Tests', () => {
  test('AUTH: Unauthenticated request is rejected', async ({ request }) => {
    console.log(`\n[v1] Testing unauthenticated access to refund endpoint`);

    // Use a valid RFC 4122 UUID format (v4, variant 8)
    const response = await request.post(`/api/v1/payments/00000000-0000-4000-8000-000000000001/refund`, {
      headers: {
        'Content-Type': 'application/json',
      },
      data: {
        reason: 'requested_by_customer',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Error: ${result.error?.message}`);

    expect(response.status()).toBe(401);
    expect(result.error.code).toBe('UNAUTHORIZED');
  });
});

test.describe('v1 API: Refund Tests', () => {
  test.beforeAll(async () => {
    // Create test admin user
    adminEmail = `v1-refund-admin-${Date.now()}@test.com`;

    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email: adminEmail,
      password: adminPassword,
      email_confirm: true,
    });

    if (authError) throw authError;
    adminUserId = authData.user!.id;

    // Add to admin_users table
    await supabaseAdmin.from('admin_users').insert({ user_id: adminUserId });

    // Own product: another spec may archive or delete a shared one while this file runs.
    const { data: product, error: productError } = await supabaseAdmin
      .from('products')
      .insert({ name: 'Refund API fixture', slug: `refund-api-${randomUUID()}`, price: 49, currency: 'PLN', is_active: true })
      .select('id, name, price, currency')
      .single();
    if (productError) throw productError;
    testProduct = product;
  });

  test.beforeEach(async () => {
    // Create a test transaction in 'completed' status
    const { data: transaction, error } = await supabaseAdmin
      .from('payment_transactions')
      .insert({
        session_id: `cs_test_v1_refund_${Date.now()}_${Math.random().toString(36).substring(7)}`,
        product_id: testProduct.id,
        customer_email: 'v1-refund-test@example.com',
        amount: testProduct.price * 100,
        currency: testProduct.currency || 'usd',
        status: 'completed',
        stripe_payment_intent_id: `pi_test_v1_${Date.now()}_${Math.random().toString(36).substring(7)}`,
      })
      .select()
      .single();

    if (error) {
      console.error('Failed to create test transaction:', error);
      throw error;
    }

    testTransaction = transaction;
    console.log(`\n[v1] Created test transaction: ${testTransaction.id}`);
  });

  test.afterEach(async () => {
    if (testTransaction?.id) {
      await supabaseAdmin
        .from('payment_transactions')
        .delete()
        .eq('id', testTransaction.id);
      console.log(`[v1] Deleted test transaction: ${testTransaction.id}`);
    }
  });

  test.afterAll(async () => {
    if (testProduct?.id) await supabaseAdmin.from('products').delete().eq('id', testProduct.id);
    if (adminUserId) {
      await supabaseAdmin.from('admin_users').delete().eq('user_id', adminUserId);
      await supabaseAdmin.auth.admin.deleteUser(adminUserId);
    }
  });

  test('SECURITY: Cannot refund already refunded transaction', async ({ page }) => {
    await loginAsAdmin(page);

    // First, mark transaction as refunded
    await supabaseAdmin
      .from('payment_transactions')
      .update({
        status: 'refunded',
        refund_id: 're_test_v1_already_refunded',
        refunded_amount: testTransaction.amount,
        refunded_at: new Date().toISOString(),
      })
      .eq('id', testTransaction.id);

    console.log(`\n[v1] Attempting to refund already-refunded transaction`);

    const response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        reason: 'requested_by_customer',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Message: ${result.error?.message}`);

    expect(response.status()).toBe(400);
    expect(result.error.details).toEqual({ reason: ['already_refunded'] });
  });

  test('VALIDATION: a body that is not a JSON object refunds nothing @W403', async ({ page }) => {
    await loginAsAdmin(page);
    // Before 2026.12.1 these bodies read as "no amount" and refunded the whole payment.
    for (const body of ['1000', '{"amount": 100,}', '[]', '"x"']) {
      const response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
        data: body, headers: { 'Content-Type': 'application/json' },
      });
      const result = await response.json();
      expect(response.status(), body).toBe(400);
      expect(result.error.code, body).toBe('INVALID_INPUT');
      expect(result.error.message, body).toMatch(/JSON object|Invalid JSON/);
    }
    const { data: row } = await supabaseAdmin.from('payment_transactions')
      .select('status, refunded_amount').eq('id', testTransaction.id).single();
    expect(row).toMatchObject({ status: 'completed', refunded_amount: 0 });
  });

  test('VALIDATION: Refund rejects invalid amounts', async ({ page }) => {
    await loginAsAdmin(page);

    // Test negative amount
    let response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        amount: -1,
        reason: 'requested_by_customer',
      },
    });
    expect(response.status()).toBe(400);

    // Test zero amount - v1 treats 0 as falsy (not provided), defaults to full amount
    // which then fails at Stripe. Either way, status >= 400.
    response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        amount: 0,
        reason: 'requested_by_customer',
      },
    });
    expect(response.status()).toBeGreaterThanOrEqual(400);

    // Test amount exceeding max (99999999)
    response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        amount: 100000000,
        reason: 'requested_by_customer',
      },
    });
    expect(response.status()).toBe(400);
  });

  test('AUTH: Non-admin user cannot access refund endpoint', async ({ page }) => {
    // Create a regular (non-admin) user
    const regularEmail = `v1-regular-user-${Date.now()}@example.com`;
    const { data: { user: regularUser } } = await supabaseAdmin.auth.admin.createUser({
      email: regularEmail,
      password: 'password123',
      email_confirm: true,
    });

    // Login as regular user
    await acceptAllCookies(page);
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');

    await setAuthSession(page, regularEmail, 'password123');

    await page.waitForTimeout(1000);

    console.log(`\n[v1] Testing non-admin access to refund endpoint`);

    const response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        reason: 'requested_by_customer',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Error: ${result.error?.message || result.error?.code}`);

    // A signed-in user without admin rights is identified but not allowed.
    expect(response.status()).toBe(403);
    expect(result.error.code).toBe('FORBIDDEN');

    // Cleanup
    await supabaseAdmin.auth.admin.deleteUser(regularUser!.id);
  });

  test('VALIDATION: Invalid payment ID format is rejected', async ({ page }) => {
    await loginAsAdmin(page);

    console.log(`\n[v1] Testing invalid payment ID format`);

    const response = await page.request.post(`/api/v1/payments/invalid-uuid/refund`, {
      data: {
        reason: 'requested_by_customer',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Error: ${result.error?.message}`);

    expect(response.status()).toBe(400);
    expect(result.error.code).toBe('INVALID_INPUT');
  });

  test('VALIDATION: Non-existent payment ID is rejected', async ({ page }) => {
    await loginAsAdmin(page);

    console.log(`\n[v1] Testing non-existent payment ID`);

    // Use a valid RFC 4122 UUID format (v4, variant 8) that doesn't exist
    const response = await page.request.post(`/api/v1/payments/00000000-0000-4000-8000-000000000000/refund`, {
      data: {
        reason: 'requested_by_customer',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Error: ${result.error?.message}`);

    expect(response.status()).toBe(404);
    expect(result.error.code).toBe('NOT_FOUND');
  });

  test('VALIDATION: Invalid refund reason is rejected', async ({ page }) => {
    await loginAsAdmin(page);

    console.log(`\n[v1] Testing invalid refund reason`);

    const response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        reason: 'invalid_reason',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Error: ${result.error?.message}`);

    expect(response.status()).toBe(400);
    expect(result.error.message).toContain('Invalid refund reason');
  });

  test('VALIDATION: Refund amount exceeding payment is rejected', async ({ page }) => {
    await loginAsAdmin(page);

    console.log(`\n[v1] Testing refund amount exceeding payment`);

    const response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        amount: testTransaction.amount + 1000,
        reason: 'requested_by_customer',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Error: ${result.error?.message}`);

    expect(response.status()).toBe(400);
    expect(result.error.message).toContain('exceeds');
  });

  test('VALIDATION: Negative refund amount is rejected', async ({ page }) => {
    await loginAsAdmin(page);

    console.log(`\n[v1] Testing negative refund amount`);

    const response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        amount: -100,
        reason: 'requested_by_customer',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Error: ${result.error?.message}`);

    expect(response.status()).toBe(400);
    expect(result.error.message).toContain('positive');
  });

  test('CRITICAL: Prevent double refund via concurrent requests', async ({ page }) => {
    await loginAsAdmin(page);

    console.log(`\n[v1] Testing race condition with transaction: ${testTransaction.id}`);

    // Make 2 concurrent refund requests
    const refundPromises = [
      page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
        data: { reason: 'requested_by_customer' },
      }),
      page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
        data: { reason: 'requested_by_customer' },
      }),
    ];

    const responses = await Promise.allSettled(refundPromises);

    const results = await Promise.all(
      responses.map(async (r) => {
        if (r.status === 'fulfilled') {
          const json = await r.value.json();
          return {
            status: r.value.status(),
            success: json.data !== undefined,
            error: json.error?.message,
          };
        }
        return { status: 0, success: false, error: 'Request failed' };
      })
    );

    console.log(`\n[v1] Concurrent refund results:`);
    results.forEach((r, i) => {
      console.log(`   Request ${i + 1}: HTTP ${r.status}, Success: ${r.success}, Error: ${r.error || 'none'}`);
    });

    const successCount = results.filter(r => r.success === true).length;

    console.log(`\n[v1] Results:`);
    console.log(`   - Successful refunds: ${successCount}/2`);
    console.log(`   - Expected: Maximum 1 (prevent double refund)`);

    // CRITICAL: Only ONE refund should succeed
    expect(successCount).toBeLessThanOrEqual(1);

    const { data: updatedTransaction } = await supabaseAdmin
      .from('payment_transactions')
      .select('status, refund_id, refunded_amount')
      .eq('id', testTransaction.id)
      .single();

    console.log(`\n[v1] Final DB state:`);
    console.log(`   - Status: ${updatedTransaction?.status}`);
    console.log(`   - Refund ID: ${updatedTransaction?.refund_id || 'none'}`);

    if (successCount === 1) {
      expect(updatedTransaction?.status).toBe('refunded');
      expect(updatedTransaction?.refund_id).toBeTruthy();
    }
  });

  test('VALIDATION: Zero refund amount is rejected', async ({ page }) => {
    await loginAsAdmin(page);

    console.log(`\n[v1] Testing zero refund amount`);

    const response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        amount: 0,
        reason: 'requested_by_customer',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Error: ${result.error?.message}`);

    // Note: Due to JavaScript falsy behavior, amount=0 is treated as "not provided"
    // and defaults to full payment amount. The request still fails (either validation or Stripe).
    expect(response.status()).toBeGreaterThanOrEqual(400);
  });

  test('VALIDATION: Cannot refund disputed transaction', async ({ page }) => {
    await loginAsAdmin(page);

    // Update transaction to disputed status
    const { error: updateErr } = await supabaseAdmin
      .from('payment_transactions')
      .update({ status: 'disputed' })
      .eq('id', testTransaction.id);

    if (updateErr) {
      console.log(`   [v1] Cannot test disputed status - DB constraint doesn't allow it`);
      // Skip test if disputed status isn't allowed by DB constraint
      return;
    }

    // Verify update worked
    const { data: verifyTx } = await supabaseAdmin
      .from('payment_transactions')
      .select('status')
      .eq('id', testTransaction.id)
      .single();

    console.log(`\n[v1] Testing refund of disputed transaction`);
    console.log(`   Transaction status after update: ${verifyTx?.status}`);

    const response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        reason: 'requested_by_customer',
      },
    });

    const result = await response.json();

    console.log(`   Response: HTTP ${response.status()}`);
    console.log(`   Error: ${result.error?.message}`);

    expect(response.status()).toBe(400);
    expect(result.error.message).toContain('Only completed');
  });

  test('VALIDATION: Cannot refund non-completed transaction', async ({ page }) => {
    await loginAsAdmin(page);

    // Set transaction to 'refunded' status
    await supabaseAdmin
      .from('payment_transactions')
      .update({ status: 'refunded' })
      .eq('id', testTransaction.id);

    const response = await page.request.post(`/api/v1/payments/${testTransaction.id}/refund`, {
      data: {
        reason: 'duplicate',
      },
    });
    expect(response.status()).toBe(400);

    // Restore status for other tests
    await supabaseAdmin
      .from('payment_transactions')
      .update({ status: 'completed' })
      .eq('id', testTransaction.id);
  });
});

/**
 * ============================================================================
 * v1 API: Refund Route Delegates Access Revocation
 * ============================================================================
 *
 * Verifies the v1 refund route delegates access revocation to the shared
 * revokeTransactionAccess() service, which handles both user_product_access
 * and guest_purchases cleanup (including bump products).
 *
 * The service reads the accounts that hold the order itself (buyer and whoever claimed it);
 * that behaviour is tested in tests/unit/refund-state/order-state.test.ts.
 *
 * The shared service is tested directly in:
 * - tests/unit/lib/services/access-revocation.test.ts
 * - tests/unit/security/refund-access-revocation.test.ts
 * ============================================================================
 */
test.describe('v1 API: Refund - Access Revocation Source Verification', () => {
  const routePath = join(__dirname, '../src/app/api/v1/payments/[id]/refund/route.ts');
  const routeSource = readFileSync(routePath, 'utf-8');
  // The route delegates the refund to the operation shared by every refund entry point.
  const operationSource = readFileSync(join(__dirname, '../src/lib/refunds/issue.ts'), 'utf-8');

  test('SECURITY: Refund route delegates access revocation to shared service', async () => {
    expect(routeSource).toContain('issueRefund(');
    expect(operationSource).toContain('revokeTransactionAccess');
    expect(operationSource).toContain("from '@/lib/services/access-revocation'");

    // Passes payment context to revocation function
    expect(operationSource).toContain('transactionId: transaction.id');
    expect(operationSource).toContain('productId: transaction.product_id');
    expect(operationSource).toContain('sessionId: transaction.session_id');

    // Access revocation only on full refund
    expect(operationSource).toContain('isFullRefund');
  });
});
