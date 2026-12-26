/**
 * E2E Tests: Universal Cron Endpoint (/api/cron)
 *
 * Tests the job registry, security gate, and each job:
 *   - access-expired: dispatches access.expired webhooks for newly expired access; marks expiry_notified_at
 *   - cleanup-webhook-logs: deletes webhook_logs older than retention period
 *
 * @see admin-panel/src/app/api/cron/route.ts
 * @see supabase/migrations/20260304000001_add_expiry_notified_at.sql
 */

import { test, expect } from '@playwright/test';
import { supabaseAdmin } from './helpers/admin-auth';
import { deferPendingBusinessEvents } from './helpers/db-cleanup';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3777';
const CRON_SECRET = process.env.CRON_SECRET || 'dev-cron-secret-change-in-production';

function cronUrl(job: string) {
  return `${BASE_URL}/api/cron?job=${job}`;
}

function authHeader(secret = CRON_SECRET) {
  return { Authorization: `Bearer ${secret}` };
}

test.describe('Cron endpoint: security', () => {
  test('returns 401 with no credentials', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/cron?job=access-expired`);
    expect(res.status()).toBe(401);
  });

  test('returns 401 with wrong bearer token', async ({ request }) => {
    const res = await request.get(cronUrl('access-expired'), {
      headers: { Authorization: 'Bearer wrong-secret' },
    });
    expect(res.status()).toBe(401);
  });

  test('returns 401 with wrong URL secret', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/cron?job=access-expired&secret=wrong-secret`);
    expect(res.status()).toBe(401);
  });

  test('rejects URL secret even when value is correct (no query-string fallback)', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/cron?job=access-expired&secret=${encodeURIComponent(CRON_SECRET)}`);
    expect(res.status()).toBe(401);
  });

  test('returns 400 with valid secret but missing job', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/cron`, { headers: authHeader() });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.available).toEqual(expect.arrayContaining(['access-expired', 'cleanup-webhook-logs']));
  });

  test('returns 400 for unknown job name', async ({ request }) => {
    const res = await request.get(cronUrl('nonexistent-job'), { headers: authHeader() });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Unknown job');
  });
});

test.describe('Cron job: access-expired', () => {
  test.describe.configure({ mode: 'serial' });

  let testUserId: string;
  let testProductId: string;
  let testAccessId: string;
  let testEndpointId: string;
  let restoreBusinessEvents = () => {};

  test.beforeAll(async () => {
    restoreBusinessEvents = deferPendingBusinessEvents();
    // Create a test user
    const { data: userData, error: userError } = await supabaseAdmin.auth.admin.createUser({
      email: `cron-test-${Date.now()}@example.com`,
      password: 'password123',
      email_confirm: true,
    });
    if (userError) throw userError;
    testUserId = userData.user.id;

    // Create a test product
    const { data: productData, error: productError } = await supabaseAdmin
      .from('products')
      .insert({ name: 'Cron Test Product', slug: `cron-test-${Date.now()}`, price: 0 })
      .select('id')
      .single();
    if (productError) throw productError;
    testProductId = productData.id;

    // Create a webhook endpoint subscribed to access.expired
    // URL intentionally unreachable — dispatch will fail, but webhook_logs entry is always written
    const { data: epData, error: epError } = await supabaseAdmin
      .from('webhook_endpoints')
      .insert({
        url: 'http://localhost:19999/cron-test-hook',
        events: ['access.expired'],
        secret: 'test-secret',
        is_active: true,
      })
      .select('id')
      .single();
    if (epError) throw epError;
    testEndpointId = epData.id;
  });

  test.afterAll(async () => {
    if (testEndpointId) await supabaseAdmin.from('webhook_endpoints').delete().eq('id', testEndpointId);
    if (testUserId) await supabaseAdmin.auth.admin.deleteUser(testUserId);
    if (testProductId) await supabaseAdmin.from('products').delete().eq('id', testProductId);
    restoreBusinessEvents();
  });

  test('processes 0 rows when nothing is expired', async ({ request }) => {
    const res = await request.get(cronUrl('access-expired'), { headers: authHeader() });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.job).toBe('access-expired');
    // processed may be 0 or positive (other tests), but it must not error
    expect(body.errors).toBe(0);
  });

  test('fires webhook and sets expiry_notified_at for expired access', async ({ request }) => {
    // Insert access record: granted 2h ago, expired 1h ago, not yet notified
    // access_expires_at must be > access_granted_at (DB constraint)
    const grantedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const expiredAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { data: accessData, error: insertError } = await supabaseAdmin
      .from('user_product_access')
      .insert({
        user_id: testUserId,
        product_id: testProductId,
        access_granted_at: grantedAt,
        access_expires_at: expiredAt,
        expiry_notified_at: null,
      })
      .select('id')
      .single();
    if (insertError) throw insertError;
    testAccessId = accessData.id;

    // Run the cron job
    const res = await request.get(cronUrl('access-expired'), { headers: authHeader() });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.job).toBe('access-expired');
    expect(body.processed).toBeGreaterThanOrEqual(1);
    expect(body.errors).toBe(0);

    // Verify expiry_notified_at was set
    const { data: updatedRow } = await supabaseAdmin
      .from('user_product_access')
      .select('expiry_notified_at')
      .eq('id', testAccessId)
      .single();

    expect(updatedRow?.expiry_notified_at).not.toBeNull();
  });

  test('dispatch attempt is recorded in webhook_logs', async ({ request }) => {
    await expect.poll(async () => {
      const result = await request.get(cronUrl('business-events'), { headers: authHeader() });
      expect(result.status()).toBe(200);
      // The endpoint listens to every product, so leftovers of other suites in the shared database would be counted too.
      const logs = await supabaseAdmin.from('webhook_logs').select('id').eq('endpoint_id', testEndpointId).eq('event_type', 'access.expired').eq('payload->data->product->>id', testProductId);
      expect(logs.error).toBeNull();
      return logs.data?.length ?? 0;
    }, { timeout: 30000 }).toBe(1);
    const { data: logs, error } = await supabaseAdmin
      .from('webhook_logs')
      .select('id, event_type, status, http_status')
      .eq('endpoint_id', testEndpointId)
      .eq('event_type', 'access.expired')
      .eq('payload->data->product->>id', testProductId)
      .order('created_at', { ascending: false })
      .limit(1);

    expect(error).toBeNull();
    expect(logs).toHaveLength(1);
    expect(logs![0].event_type).toBe('access.expired');
    // Status is 'pending_retry' because the endpoint URL is unreachable (SSRF guard rejects
    // localhost) — a failed first attempt now schedules a retry instead of staying as 'failed'.
    // 'success' is kept in the list for the rare case where the endpoint actually answers.
    expect(['pending_retry', 'permanently_failed', 'success']).toContain(logs![0].status);
  });

  test('does not re-process already-notified records', async ({ request }) => {
    // Ensure testAccessId is already notified from previous test
    const { data: row } = await supabaseAdmin
      .from('user_product_access')
      .select('expiry_notified_at')
      .eq('id', testAccessId)
      .single();
    expect(row?.expiry_notified_at).not.toBeNull();

    // Run job again
    const res = await request.get(cronUrl('access-expired'), { headers: authHeader() });
    expect(res.status()).toBe(200);
    const body = await res.json();
    // Processed count should not increase (row already has expiry_notified_at set)
    // We can't assert exact 0 because other records may exist, but errors must be 0
    expect(body.errors).toBe(0);

    // The notified_at should not have changed
    const { data: rowAfter } = await supabaseAdmin
      .from('user_product_access')
      .select('expiry_notified_at')
      .eq('id', testAccessId)
      .single();
    expect(rowAfter?.expiry_notified_at).toBe(row?.expiry_notified_at);
  });
});

test.describe('Cron job: cleanup-webhook-logs', () => {
  let oldLogId: string;
  let newLogId: string;
  let endpointId: string;

  test.beforeAll(async () => {
    // Need an endpoint to attach logs to
    const { data: ep } = await supabaseAdmin
      .from('webhook_endpoints')
      .insert({ url: 'https://example.com/cron-test-hook', events: ['test.event'], secret: 'testsecret' })
      .select('id')
      .single();
    if (!ep) return;

    endpointId = ep.id;

    // Insert an old log (40 days ago)
    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    const { data: oldLog } = await supabaseAdmin
      .from('webhook_logs')
      .insert({
        endpoint_id: endpointId,
        event_type: 'test.event',
        payload: { test: true },
        status: 'success',
        http_status: 200,
        response_body: 'ok',
        duration_ms: 50,
        created_at: oldDate,
      })
      .select('id')
      .single();
    oldLogId = oldLog?.id;

    // Insert a recent log (1 day ago)
    const recentDate = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString();
    const { data: newLog } = await supabaseAdmin
      .from('webhook_logs')
      .insert({
        endpoint_id: endpointId,
        event_type: 'test.event',
        payload: { test: true },
        status: 'success',
        http_status: 200,
        response_body: 'ok',
        duration_ms: 50,
        created_at: recentDate,
      })
      .select('id')
      .single();
    newLogId = newLog?.id;
  });

  test.afterAll(async () => {
    // Cleanup remaining records
    if (newLogId) await supabaseAdmin.from('webhook_logs').delete().eq('id', newLogId);
    if (endpointId) await supabaseAdmin.from('webhook_endpoints').delete().eq('id', endpointId);
  });

  test('deletes old logs and keeps recent ones', async ({ request }) => {
    const res = await request.get(cronUrl('cleanup-webhook-logs'), { headers: authHeader() });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.job).toBe('cleanup-webhook-logs');
    expect(body.processed).toBeGreaterThanOrEqual(1);
    expect(body.errors).toBe(0);
    expect(body.details).toContain('Deleted logs older than 30d');

    // Old log should be gone
    const { data: checkOld } = await supabaseAdmin
      .from('webhook_logs')
      .select('id')
      .eq('id', oldLogId)
      .maybeSingle();
    expect(checkOld).toBeNull();

    // Recent log should still exist
    if (newLogId) {
      const { data: checkNew } = await supabaseAdmin
        .from('webhook_logs')
        .select('id')
        .eq('id', newLogId)
        .maybeSingle();
      expect(checkNew?.id).toBe(newLogId);
    }
  });
});

test.describe('Cron job: webhook-deliveries-retry', () => {
  test.describe.configure({ mode: 'serial' });

  let endpointId: string;
  const insertedLogIds: string[] = [];

  test.beforeAll(async () => {
    const random = Math.random().toString(36).slice(2, 8);
    const { data: endpoint, error } = await supabaseAdmin
      .from('webhook_endpoints')
      .insert({
        url: `https://example.com/cron-retry-${random}`,
        events: ['purchase.completed'],
        is_active: true,
        secret: `whsec_test_${random}`,
      })
      .select('id')
      .single();
    if (error) throw error;
    endpointId = endpoint.id;
  });

  test.afterAll(async () => {
    if (insertedLogIds.length > 0) {
      await supabaseAdmin.from('webhook_logs').delete().in('id', insertedLogIds);
    }
    if (endpointId) {
      await supabaseAdmin.from('webhook_endpoints').delete().eq('id', endpointId);
    }
  });

  test('processes due retries, advances state, and reports counts', async ({ request }) => {
    // The job takes the 50 longest overdue rows: ours must come before retries left by other suites.
    const past = '2000-01-01T00:00:00Z';
    const { data: row } = await supabaseAdmin
      .from('webhook_logs')
      .insert({
        endpoint_id: endpointId,
        event_type: 'purchase.completed',
        payload: { event: 'purchase.completed', timestamp: new Date().toISOString(), data: { test: true } },
        status: 'pending_retry',
        attempt_count: 1,
        max_attempts: 5,
        next_retry_at: past,
        http_status: 503,
        duration_ms: 0,
      })
      .select('id')
      .single();
    insertedLogIds.push(row!.id);

    const res = await request.get(cronUrl('webhook-deliveries-retry'), { headers: authHeader() });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.job).toBe('webhook-deliveries-retry');
    expect(typeof body.processed).toBe('number');
    expect(body.processed).toBeGreaterThanOrEqual(1);

    const { data: updated } = await supabaseAdmin
      .from('webhook_logs')
      .select('status, attempt_count')
      .eq('id', row!.id)
      .single();
    expect(updated!.attempt_count).toBeGreaterThanOrEqual(2);
    expect(['success', 'pending_retry', 'permanently_failed']).toContain(updated!.status);
  });

  test('leaves a delivery alone until its retry is due', async ({ request }) => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const { data: row } = await supabaseAdmin
      .from('webhook_logs')
      .insert({
        endpoint_id: endpointId,
        event_type: 'purchase.completed',
        payload: { event: 'purchase.completed', timestamp: new Date().toISOString(), data: { test: true } },
        status: 'pending_retry',
        attempt_count: 1,
        max_attempts: 5,
        next_retry_at: future,
        http_status: 503,
        duration_ms: 0,
      })
      .select('id, next_retry_at')
      .single()
      .throwOnError();
    insertedLogIds.push(row!.id);

    const res = await request.get(cronUrl('webhook-deliveries-retry'), { headers: authHeader() });
    expect(res.status()).toBe(200);
    const { data: untouched } = await supabaseAdmin
      .from('webhook_logs').select('status, attempt_count, next_retry_at').eq('id', row!.id).single().throwOnError();
    expect(untouched).toEqual({ status: 'pending_retry', attempt_count: 1, next_retry_at: row!.next_retry_at });
  });

  test('reports webhook-deliveries-retry in JOB_REGISTRY listing', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/cron`, { headers: authHeader() });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.available).toContain('webhook-deliveries-retry');
  });
});
