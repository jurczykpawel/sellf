/** Committed business changes handed to the signed, persistent delivery queue. @see supabase/migrations/20261110235905_release_2026_11_0_fulfillment_core.sql */
import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { minorOrderLines } from '@/lib/orders/event-money';
import { WebhookService } from '@/lib/services/webhook-service';
import { buildLicenseRevokeWebhookData, buildLicenseRestoreWebhookData, buildLicenseIssuedWebhookData } from '@/lib/services/license-revoke-webhook-payload';
import { buildTransferRefundIssuedPayload } from '@/lib/services/refund-webhook-payload';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';
import { encryptStoredWebhookSecrets } from '@/lib/webhooks/signing-secret';
import type { RevokedLicenseRow } from '@/lib/services/license-revoke-webhook-payload';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/types/database';
import type { AuthResult } from '@/lib/api';

export interface EventActor { type: 'user' | 'api_key'; id: string }
export function accessActor(auth: AuthResult): EventActor {
  return { type: auth.method === 'api_key' ? 'api_key' : 'user', id: auth.method === 'api_key' ? auth.apiKey.id : auth.admin.userId };
}
export function mutateAccess(db: SupabaseClient<Database>, action: 'grant' | 'update' | 'revoke', userId: string, actor: EventActor, values: Record<string, Json> = {}, accessId?: string, productId?: string) {
  return db.rpc('mutate_access', { p_action: action, p_user_id: userId, p_actor: { ...actor }, p_values: values, p_access_id: accessId, p_product_id: productId });
}
/**
 * Admin access change and its audit_log entry in ONE transaction (mutate_access_audited): the entry is
 * written only when a row changed, and never without the change. `audit` lands in new_values (grant,
 * update) or old_values (revoke). The actor must be the admin's auth user.
 */
export function mutateAccessAudited(db: SupabaseClient<Database>, action: 'grant' | 'update' | 'revoke', userId: string, adminUserId: string, audit: Record<string, Json>, values: Record<string, Json> = {}, accessId?: string, productId?: string) {
  return db.rpc('mutate_access_audited', { p_action: action, p_user_id: userId, p_actor: { type: 'user', id: adminUserId }, p_values: values, p_access_id: accessId, p_product_id: productId, p_audit: audit });
}
const DETECTION_STEPS = ['capture_expired_access', 'capture_expired_licenses', 'capture_due_renewal_notices'] as const;

export async function runBusinessEvents(db = createAdminClient()): Promise<{ processed: number; errors: number }> {
  // Readable signing secrets written after start (manual SQL, demo reset) are encrypted here;
  // with none left this is one select that returns no rows.
  await encryptStoredWebhookSecrets(db);
  // Detection and delivery are independent: claiming counts an attempt, so a failed detection
  // step must not keep the claimed events from being delivered.
  let detectionErrors = 0;
  for (const step of DETECTION_STEPS) {
    const failed = await db.rpc(step).then(result => Boolean(result.error), () => true);
    if (failed) { detectionErrors++; console.error('[business-events] Detection step unavailable:', step); }
  }
  const claimed = await db.rpc('claim_business_events');
  if (claimed.error) { console.error('[business-events] Queue unavailable'); return { processed: 0, errors: detectionErrors + 1 }; }
  let processed = 0, errors = detectionErrors;
  for (const event of claimed.data ?? []) {
    try {
      const data = event.payload as Record<string, any>;
      let payload: unknown = event.event_type === 'order.abandoned' ? { ...data, customer: { ...data.customer, email: data.customer?.email === 'pending@sellf.app' ? null : data.customer?.email ?? null }, lines: minorOrderLines(data.lines ?? []) } : data;
      if (event.event_type.startsWith('license.')) {
        const row = data.licenseRow as RevokedLicenseRow;
        const origin = getCanonicalOriginOrNull() ?? '';
        const licensePayload = event.event_type === 'license.issued'
          ? buildLicenseIssuedWebhookData(row, origin)
          : event.event_type === 'license.restored'
          ? buildLicenseRestoreWebhookData(row, origin, event.created_at)
          : buildLicenseRevokeWebhookData(row, origin);
        payload = { ...licensePayload, ...(data.previousKid && { previousKid: data.previousKid }), ...(data.disputeId && { dispute: { stripeDisputeId: data.disputeId } }) };
      }
      // A bank transfer refund: the same refund.issued payload as a Stripe refund.
      if (event.event_type === 'refund.issued') payload = await buildTransferRefundIssuedPayload(db, data as Parameters<typeof buildTransferRefundIssuedPayload>[1]);
      const productIds = event.event_type === 'order.abandoned'
        ? [...new Set([event.product_id, ...(data.lines ?? []).map((line: { product_id: string | null }) => line.product_id)].filter((id): id is string => Boolean(id)))]
        : event.product_id ?? undefined; // partner payouts are account-level (no product)
      const isProductLifecycle = ['product.created', 'product.updated', 'product.deleted'].includes(event.event_type);
      const selectedEndpointIds = isProductLifecycle ? data._selectedEndpointIds as string[] | undefined : undefined;
      if (isProductLifecycle) {
        const publicPayload = { ...data };
        delete publicPayload._selectedEndpointIds;
        payload = publicPayload;
      }
      await WebhookService.trigger(event.event_type, payload, db, productIds, `business_${event.id}`,
        ...(selectedEndpointIds === undefined ? [] : [selectedEndpointIds]));
      const saved = await db.from('business_events').update({ dispatched_at: new Date().toISOString() }).eq('id', event.id);
      if (saved.error) throw Error('Event handoff unavailable');
      processed++;
    } catch (error) {
      errors++;
      // Growing wait between attempts, abandoned after the last one (visible in the webhook deliveries panel).
      const failed = await db.rpc('fail_business_event', { p_id: event.id, p_error: error instanceof Error ? error.message : 'delivery_failed' });
      if (failed.error) console.error('[business-events] Event awaiting retry:', event.id);
      else console.error(failed.data ? '[business-events] Event abandoned after its last attempt:' : '[business-events] Event awaiting retry:', event.id);
    }
  }
  return { processed, errors };
}
let timer: ReturnType<typeof setInterval> | undefined;
let running = false;
/** PM2 runtime handles expiry and pending changes even without an external cron. */
export function startBusinessEvents(): void {
  if (timer || process.env.E2E_MODE === 'true' || process.env.NODE_ENV !== 'production' || process.env.NEXT_PHASE === 'phase-production-build') return;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    void runBusinessEvents().catch(() => console.error('[business-events] Cycle unavailable')).finally(() => { running = false; });
  }, 30_000);
  timer.unref();
}
export function stopBusinessEvents(): void { if (timer) clearInterval(timer); timer = undefined; }
