/**
 * SECURITY TEST: Coupon Race Condition (TOCTOU)
 *
 * Tests for Time-Of-Check to Time-Of-Use vulnerability in coupon verification.
 * Uses reservation system to prevent race conditions.
 */

import { test, expect } from '@playwright/test';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { deleteCoupons } from './helpers/db-cleanup';

// Helper to create fresh Supabase admin client
function createFreshAdminClient(): SupabaseClient {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || 'sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz';
  return createClient(supabaseUrl, serviceRoleKey);
}

// Owned, purchasable-now product: borrowing "any active product" picked a seed product
// whose sale starts tomorrow, and coupon checks rightly answered 404 for it.
async function createOwnedProduct(admin: SupabaseClient): Promise<string> {
  const { data, error } = await admin.from('products').insert({
    name: 'Coupon Race Test Product', slug: `coupon-race-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    price: 100, currency: 'USD', is_active: true, vat_rate: 23, price_includes_vat: true,
  }).select('id').single();
  if (error || !data) throw new Error(`Owned product insert failed: ${error?.message}`);
  return data.id;
}

async function deleteOwnedProduct(admin: SupabaseClient, id: string): Promise<void> {
  await admin.from('payment_transactions').delete().eq('product_id', id);
  await admin.from('products').delete().eq('id', id);
}

test.describe('Coupon Race Condition Security', () => {
  let couponId: string;
  let couponCode: string;
  let productId: string;
  let supabaseAdmin: SupabaseClient;

  test.beforeAll(async () => {
    supabaseAdmin = createFreshAdminClient();

    productId = await createOwnedProduct(supabaseAdmin);

    // Create a coupon with usage_limit_global = 1
    // Note: Add random suffix to avoid duplicate key errors with parallel workers
    couponCode = 'RACE_GLOBAL_' + Date.now() + '_' + Math.random().toString(36).substring(7).toUpperCase();
    const { data: coupon, error } = await supabaseAdmin
      .from('coupons')
      .insert({
        code: couponCode,
        discount_type: 'percentage',
        discount_value: 50,
        usage_limit_global: 1, // CRITICAL: Only 1 use allowed
        usage_limit_per_user: 1,
        current_usage_count: 0,
        is_active: true,
        starts_at: new Date(Date.now() - 1000).toISOString(),
      })
      .select()
      .single();

    if (error) throw error;
    couponId = coupon.id;
    console.log(`Created coupon: ${couponCode} (limit=1, id=${couponId})`);
  });

  test.beforeEach(async () => {
    // DB-level rate limit (check_rate_limit, 20/min) AND the application-level
    // bucket (/api/coupons/verify → checkRateLimit('coupon_verify', 30/h)). The
    // latter is per-IP/fingerprint and survives across runs without a DB reset.
    await supabaseAdmin.from('rate_limits').delete().in('function_name', ['verify_coupon', 'global_verify_coupon']);
    // "Pay" has its own bucket of 5 a minute per source, which an earlier spec may have used up.
    await supabaseAdmin.from('application_rate_limits').delete().in('action_type', ['coupon_verify', 'update_payment_metadata']);
  });

  test.afterAll(async () => {
    // Cleanup test data
    await deleteCoupons([couponId]);
    // The race winner creates a real payment_transaction on the owned product.
    if (productId) await deleteOwnedProduct(supabaseAdmin, productId);
  });

  test('SECURITY: Prevent race condition in coupon usage limit', async ({ request, baseURL }) => {
    // Concurrent buyers may all verify and open a checkout; only one of them may get through "Pay"
    // with a coupon limited to one use.

    const verifyAndUseCoupon = async (email: string) => {
      // Step 1: Verify coupon
      const verifyResponse = await request.post('/api/coupons/verify', {
        data: {
          code: couponCode,
          productId: productId,
          email: email,
        }
      });

      const verification = await verifyResponse.json();

      if (!verification.valid) {
        return { success: false, reason: verification.error || 'verification_failed' };
      }

      // RACE WINDOW: Between verification and redemption
      // Another request can verify the same coupon here!

      // Step 2: Create checkout with coupon
      const checkoutResponse = await request.post('/api/create-payment-intent', {
        data: {
          productId: productId,
          email: email,
          couponCode: couponCode,
        }
      });

      if (!checkoutResponse.ok()) return { success: false, reason: await checkoutResponse.text() };

      // Step 3: "Pay" holds the use; opening a checkout holds nothing.
      const { clientSecret, bindingToken } = await checkoutResponse.json();
      const payResponse = await request.post('/api/update-payment-metadata', {
        headers: { Origin: baseURL! }, // the route refuses a session write without the site's own origin
        data: { clientSecret, bindingToken, productId, email, firstName: 'Race', lastName: 'Buyer', termsAccepted: true }
      });

      return payResponse.ok()
        ? { success: true }
        : { success: false, reason: await payResponse.text() };
    };

    // Launch 10 concurrent requests with different emails
    // EXPECTED BEHAVIOR: exactly the limit (usage_limit_global = 1) gets through "Pay"

    const results = await Promise.all([
      verifyAndUseCoupon('user1@example.com'),
      verifyAndUseCoupon('user2@example.com'),
      verifyAndUseCoupon('user3@example.com'),
      verifyAndUseCoupon('user4@example.com'),
      verifyAndUseCoupon('user5@example.com'),
      verifyAndUseCoupon('user6@example.com'),
      verifyAndUseCoupon('user7@example.com'),
      verifyAndUseCoupon('user8@example.com'),
      verifyAndUseCoupon('user9@example.com'),
      verifyAndUseCoupon('user10@example.com'),
    ]);

    const successCount = results.filter(r => r.success).length;
    const failureCount = results.filter(r => !r.success).length;

    console.log(`\n🔍 RACE CONDITION TEST (GLOBAL LIMIT):`);
    console.log(`   - Coupon usage limit: 1`);
    console.log(`   - Concurrent requests: 10`);
    console.log(`   - Successful checkouts: ${successCount}`);
    console.log(`   - Failed checkouts: ${failureCount}`);

    // CRITICAL: Should be at most 1 success
    // If > 1, race condition vulnerability exists
    expect(successCount).toBe(1);

    // Verify remaining requests were properly rejected, by the coupon itself among others
    expect(failureCount).toBeGreaterThanOrEqual(9);
    const reasons = results.flatMap(r => r.reason ? [r.reason] : []);
    console.log(`   - Refused by the coupon: ${reasons.filter(r => r.includes('coupon_unavailable')).length}, by the rate limit: ${reasons.filter(r => r.includes('Too many')).length}`);
    expect(reasons.some(reason => reason.includes('coupon_unavailable'))).toBe(true);
  });

  test('SECURITY: Repeated storefront checks by one buyer stay valid and hold no slot', async ({ request }) => {
    const perUserCode = 'PERUSER_' + Date.now();
    const { data: perUserCoupon, error } = await supabaseAdmin
      .from('coupons')
      .insert({
        code: perUserCode, discount_type: 'percentage', discount_value: 25,
        usage_limit_global: 100, usage_limit_per_user: 1, current_usage_count: 0,
        is_active: true, starts_at: new Date(Date.now() - 1000).toISOString(),
      })
      .select()
      .single();
    if (error) throw error;

    const email = 'sameuser@example.com';
    const results = await Promise.all(Array(5).fill(null).map(() =>
      request.post('/api/coupons/verify', { data: { code: perUserCode, productId, email } })));
    const responses = await Promise.all(results.map(r => r.json()));
    expect(responses.filter(r => r.valid)).toHaveLength(5);
    const { count } = await supabaseAdmin.from('coupon_reservations').select('*', { count: 'exact', head: true }).eq('coupon_id', perUserCoupon.id);
    expect(count).toBe(0);

    await deleteCoupons([perUserCoupon.id]);
  });

  test('SECURITY: Per-user limit blocks payment after first redemption', async ({ request }) => {
    // Create coupon with per-user limit = 1
    // Note: Code must be uppercase because verify_coupon uppercases the input
    const randomSuffix = Math.random().toString(36).substring(7).toUpperCase();
    const limitCode = 'LIMIT_' + Date.now() + '_' + randomSuffix;
    const { data: limitCoupon, error } = await supabaseAdmin
      .from('coupons')
      .insert({
        code: limitCode,
        discount_type: 'percentage',
        discount_value: 25,
        usage_limit_global: 100,
        usage_limit_per_user: 1, // Only 1 use per user
        current_usage_count: 0,
        is_active: true,
        starts_at: new Date(Date.now() - 1000).toISOString(),
      })
      .select()
      .single();

    if (error) throw error;

    const email = 'peruser-test@example.com';

    // Simulate first redemption by adding to coupon_redemptions
    const { error: insertError } = await supabaseAdmin.from('coupon_redemptions').insert({
      coupon_id: limitCoupon.id,
      customer_email: email,
      discount_amount: 25, // Required field - the discount amount that was applied
    });

    if (insertError) {
      console.log('Failed to insert redemption:', insertError);
      throw insertError;
    }

    // Verify redemption was inserted
    const { count } = await supabaseAdmin
      .from('coupon_redemptions')
      .select('*', { count: 'exact' })
      .eq('coupon_id', limitCoupon.id)
      .eq('customer_email', email);

    console.log(`\n🔍 PER-USER LIMIT ENFORCEMENT TEST:`);
    console.log(`   - Coupon code: ${limitCode}`);
    console.log(`   - Coupon ID: ${limitCoupon.id}`);
    console.log(`   - Redemptions in DB: ${count}`);
    console.log(`   - Per-user limit: ${limitCoupon.usage_limit_per_user}`);
    console.log(`   - Product ID: ${productId}`);

    // Now same user tries to verify again - should fail
    const verifyResponse = await request.post('/api/coupons/verify', {
      data: { code: limitCode, productId, email }
    });
    const result = await verifyResponse.json();

    console.log(`   - Verify result: ${JSON.stringify(result)}`);

    // Should be blocked - user already used their 1 allowed redemption.
    // verify endpoint collapses all invalid reasons to {valid: false}
    // (no reason enumeration) — see commit 9a5f530.
    expect(result.valid).toBe(false);

    console.log(`✅ CORRECT: Per-user limit blocks after first redemption`);

    // Cleanup
    await deleteCoupons([limitCoupon.id]);
  });

  test('SECURITY: Reservation expires after timeout', async ({ request }) => {
    // Create a fresh coupon for this test
    const expireCode = 'EXPIRE_' + Date.now();
    const { data: expireCoupon, error } = await supabaseAdmin
      .from('coupons')
      .insert({
        code: expireCode,
        discount_type: 'percentage',
        discount_value: 10,
        usage_limit_global: 1,
        current_usage_count: 0,
        is_active: true,
        starts_at: new Date(Date.now() - 1000).toISOString(),
      })
      .select()
      .single();

    if (error) throw error;

    // The first buyer's payment start reserves the only slot (what create-payment-intent does).
    const { data: result1 } = await supabaseAdmin.rpc('verify_coupon', {
      code_param: expireCode, product_id_param: productId, customer_email_param: 'first@example.com', currency_param: 'USD' });

    console.log(`\n🔍 RESERVATION EXPIRY TEST:`);
    console.log(`   - First reservation: ${result1?.valid ? 'Reserved' : 'Failed'}`);

    expect(result1?.valid).toBe(true);

    // Second user tries immediately - should be blocked by reservation
    const verify2 = await request.post('/api/coupons/verify', {
      data: { code: expireCode, productId, email: 'second@example.com' }
    });
    const result2 = await verify2.json();

    console.log(`   - Second verify (immediate): ${result2.valid ? 'Reserved' : 'Blocked'}`);
    expect(result2.valid).toBe(false);

    // Manually expire the reservation (simulate timeout)
    await supabaseAdmin
      .from('coupon_reservations')
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('coupon_id', expireCoupon.id);

    // Clean up expired reservations
    await supabaseAdmin.rpc('cleanup_expired_reservations');

    // Now second user should be able to verify
    const verify3 = await request.post('/api/coupons/verify', {
      data: { code: expireCode, productId, email: 'second@example.com' }
    });
    const result3 = await verify3.json();

    console.log(`   - Second verify (after expiry): ${result3.valid ? 'Reserved' : 'Blocked'}`);
    expect(result3.valid).toBe(true);

    console.log(`   ✅ Reservation expiry works correctly`);

    // Cleanup
    await supabaseAdmin.from('coupon_reservations').delete().eq('coupon_id', expireCoupon.id);
    await supabaseAdmin.from('coupons').delete().eq('id', expireCoupon.id);
  });
});

test.describe('Coupon Race Condition - Edge Cases', () => {
  let productId: string;
  let supabaseAdmin: SupabaseClient;

  test.beforeAll(async () => {
    supabaseAdmin = createFreshAdminClient();

    productId = await createOwnedProduct(supabaseAdmin);
  });

  test.afterAll(async () => {
    if (productId) await deleteOwnedProduct(supabaseAdmin, productId);
  });

  test.beforeEach(async () => {
    await supabaseAdmin.from('rate_limits').delete().in('function_name', ['verify_coupon', 'global_verify_coupon']);
    await supabaseAdmin.from('application_rate_limits').delete().eq('action_type', 'coupon_verify');
  });

  test('SECURITY: Race condition with zero-remaining limit', async ({ request }) => {
    // Create coupon that's already exhausted
    const exhaustedCode = 'EXHAUSTED_' + Date.now();
    const { data: exhaustedCoupon, error } = await supabaseAdmin
      .from('coupons')
      .insert({
        code: exhaustedCode,
        discount_type: 'percentage',
        discount_value: 50,
        usage_limit_global: 1,
        current_usage_count: 1, // Already used!
        is_active: true,
        starts_at: new Date(Date.now() - 1000).toISOString(),
      })
      .select()
      .single();

    if (error) throw error;

    // Try to verify - should fail
    const results = await Promise.all([
      request.post('/api/coupons/verify', {
        data: { code: exhaustedCode, productId, email: 'user1@example.com' }
      }),
      request.post('/api/coupons/verify', {
        data: { code: exhaustedCode, productId, email: 'user2@example.com' }
      }),
    ]);

    const validCount = (await Promise.all(
      results.map(r => r.json())
    )).filter(r => r.valid).length;

    console.log(`\n🔍 EXHAUSTED COUPON TEST:`);
    console.log(`   - Already used: 1/1`);
    console.log(`   - Valid verifications: ${validCount}`);

    // All should fail - coupon is exhausted
    expect(validCount).toBe(0);
    console.log(`   ✅ Exhausted coupon correctly rejected`);

    // Cleanup
    await supabaseAdmin.from('coupons').delete().eq('id', exhaustedCoupon.id);
  });
});
