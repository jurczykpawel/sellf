/**
 * Universal Cron Endpoint
 *
 * Secured with CRON_SECRET env var. Platform-admin infrastructure only.
 *
 *   curl -H "Authorization: Bearer $CRON_SECRET" "https://yourdomain.com/api/cron?job=access-expired"
 *
 * Jobs:
 *   seat-reservations-expire  — release expired event holds (run every minute)
 *   transfer-reservations     — unpaid transfer reminder, release and their notifications (run every 5 minutes)
 *   participants-reminders     — mail buyers who chose "add participants later": 24 h after purchase and 2 days before the event (every 15 minutes)
 *   access-expired             — dispatch access.expired webhooks for newly expired access records
 *   cleanup-webhook-logs       — delete webhook_logs older than WEBHOOK_LOG_RETENTION_DAYS
 *   auth-mail-retry            — deliver purchase mails the auth mailer refused (send limit); every minute
 *   license-reissue            — sign and mail new licenses after a signing key was revoked; every minute
 *   webhook-deliveries-retry   — process due retries (status=pending_retry) with exp backoff;
 *                                push to DLQ (permanently_failed) after max_attempts
 */

import { NextRequest, NextResponse } from 'next/server';
import { handleWebhookDeliveriesRetry } from './webhook-deliveries';
import { createHash, timingSafeEqual } from 'crypto';
import { retryInvoices } from '@/lib/invoicing/service';
import { drainAffiliateWork } from '@/lib/affiliates/sync/worker';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkRateLimitForIdentifier } from '@/lib/rate-limiting';
import { runTransferJob } from '@/lib/orders/bank-transfer-service';
import { runParticipantsReminders } from '@/lib/orders/participants-service';
import { runBusinessEvents } from '@/lib/services/business-events';
import { runAuthMailRetries } from '@/lib/auth/magic-link/retry';
import { runLicenseReissue } from '@/lib/license-keys/reissue';

// ===== TYPES =====

interface CronJobResult {
  processed: number;
  errors: number;
  details?: string;
}

// ===== SECURITY =====

function isAuthorized(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[cron] CRON_SECRET env var is not set — all cron requests will be rejected');
    return false;
  }

  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return false;
  const candidate = authHeader.slice(7);
  if (!candidate) return false;

  // Hash both inputs to fixed-length digests so timingSafeEqual never sees a
  // length difference — even the length of the secret stays out of the
  // observable timing channel.
  try {
    const a = createHash('sha256').update(candidate).digest();
    const b = createHash('sha256').update(cronSecret).digest();
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

// ===== JOB: access-expired =====

async function handleAccessExpired(): Promise<CronJobResult> { return runBusinessEvents(); }

// ===== JOB: cleanup-webhook-logs =====

const raw = Number(process.env.WEBHOOK_LOG_RETENTION_DAYS);
const WEBHOOK_LOG_RETENTION_DAYS = Number.isFinite(raw) && raw > 0 ? raw : 30;

async function handleCleanupWebhookLogs(): Promise<CronJobResult> {
  const adminClient = createAdminClient();

  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - WEBHOOK_LOG_RETENTION_DAYS);

  const { count, error } = await adminClient
    .from('webhook_logs')
    .delete({ count: 'exact' })
    .lt('created_at', cutoffDate.toISOString());

  if (error) {
    console.error('[cron/cleanup-webhook-logs] Failed to cleanup logs:', error);
    throw new Error('DB cleanup failed');
  }

  return {
    processed: count ?? 0,
    errors: 0,
    details: `Deleted logs older than ${WEBHOOK_LOG_RETENTION_DAYS}d`,
  };
}

// ===== JOB: webhook-deliveries-retry =====


async function handleSeatReservationsExpire(): Promise<CronJobResult> {
  const { data, error } = await createAdminClient().rpc('expire_seat_reservations');
  if (error) throw new Error('Seat reservation cleanup failed');
  return { processed: data ?? 0, errors: 0 };
}

// ===== JOB REGISTRY =====

const JOB_REGISTRY: Record<string, () => Promise<CronJobResult>> = {
  'invoices-retry': retryInvoices,
  'affiliate-sync': async () => {
    const result = await drainAffiliateWork();
    if (!result.success) throw new Error('Affiliate queue unavailable');
    return { processed: result.data.applied, errors: result.data.failed };
  },
  'bank-transfer-overdue': () => runTransferJob(createAdminClient(), 'bank-transfer-overdue'),
  'fulfillment-resume': () => runTransferJob(createAdminClient(), 'fulfillment-resume'),
  'transfer-reservations': () => runTransferJob(createAdminClient(), 'transfer-reservations'),
  'participants-reminders': () => runParticipantsReminders(createAdminClient()),
  'seat-reservations-expire': handleSeatReservationsExpire,
  'access-expired': handleAccessExpired,
  'business-events': () => runBusinessEvents(),
  'auth-mail-retry': () => runAuthMailRetries(),
  'license-reissue': () => runLicenseReissue(),
  'cleanup-webhook-logs': handleCleanupWebhookLogs,
  'webhook-deliveries-retry': handleWebhookDeliveriesRetry,
};

// ===== HANDLER =====

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const credential = request.headers.get('Authorization')?.slice(7) ?? '';
  const credentialFingerprint = createHash('sha256').update(credential).digest('hex').slice(0, 16);
  const invocationAllowed = await checkRateLimitForIdentifier(
    'cron_invoke',
    60,
    1,
    `cron:${credentialFingerprint}`,
  );
  if (!invocationAllowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  const job = request.nextUrl.searchParams.get('job');

  if (!job) {
    return NextResponse.json(
      { error: 'Missing ?job= parameter', available: Object.keys(JOB_REGISTRY) },
      { status: 400 }
    );
  }

  const handler = JOB_REGISTRY[job];

  if (!handler) {
    return NextResponse.json(
      { error: `Unknown job: ${job}`, available: Object.keys(JOB_REGISTRY) },
      { status: 400 }
    );
  }

  try {
    const result = await handler();
    return NextResponse.json({ job, ...result });
  } catch (err) {
    console.error(`[cron/${job}] Fatal error:`, err);
    return NextResponse.json({ error: 'Cron job failed' }, { status: 500 });
  }
}
