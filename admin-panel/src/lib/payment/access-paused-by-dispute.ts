/**
 * Whether a buyer's ended access is paused by an open payment dispute rather than ended: the dispute
 * set the grant's end to the moment it suspended it, and a win gives the access back.
 * Mirrors the suspension branch of `public.disputes_holding_access` (service-only table).
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (disputes_holding_access)
 * @see docs/agents/features/payment-disputes-refunds-invoicing.md
 */
import type { SupabaseClient } from '@supabase/supabase-js';

interface AccessRow {
  id: string;
  access_expires_at: string | null;
}

export async function isAccessPausedByDispute(admin: SupabaseClient, access: AccessRow): Promise<boolean> {
  if (!access.access_expires_at) return false;
  const { data, error } = await admin
    .from('payment_disputes')
    .select('suspended_at')
    .eq('closed', false)
    .neq('status', 'won')
    .filter('account_access', 'cs', JSON.stringify([{ id: access.id }]));
  if (error) {
    console.error('[isAccessPausedByDispute] Error:', error.message);
    return false;
  }
  const endsAt = new Date(access.access_expires_at).getTime();
  return (data ?? []).some(dispute => new Date(dispute.suspended_at).getTime() === endsAt);
}
