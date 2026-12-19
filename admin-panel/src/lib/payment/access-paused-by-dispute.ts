/**
 * Whether a buyer's ended access is paused by an open payment dispute rather than ended. With no source
 * left, the access recomputation ends a grant an open dispute holds at that dispute's suspension moment
 * (the latest of them, never before the grant start), and a win gives the access back.
 * Mirrors that branch of `public.recompute_product_access` (payment_disputes is service-only).
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (recompute_product_access)
 * @see docs/agents/features/payment-disputes-refunds-invoicing.md
 */
import type { SupabaseClient } from '@supabase/supabase-js';

interface AccessRow {
  id: string;
  access_expires_at: string | null;
}

export async function isAccessPausedByDispute(admin: SupabaseClient, access: AccessRow): Promise<boolean> {
  if (!access.access_expires_at) return false;
  const [disputes, grant] = await Promise.all([
    admin.from('payment_disputes').select('suspended_at').eq('closed', false).neq('status', 'won')
      .filter('account_access', 'cs', JSON.stringify([{ id: access.id }])),
    admin.from('user_product_access').select('access_granted_at').eq('id', access.id).maybeSingle(),
  ]);
  if (disputes.error || grant.error) {
    console.error('[isAccessPausedByDispute] Error:', (disputes.error ?? grant.error)!.message);
    return false;
  }
  if (!disputes.data?.length || !grant.data) return false;
  const paused = Math.max(...disputes.data.map(dispute => new Date(dispute.suspended_at).getTime()));
  return Math.max(paused, new Date(grant.data.access_granted_at).getTime()) === new Date(access.access_expires_at).getTime();
}
