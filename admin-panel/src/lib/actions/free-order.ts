'use server';

/** The seller withdraws a free event registration. @see supabase/migrations/20261225090000_release_2026_12_7.sql */
import { z } from 'zod';
import { withAdminAuth } from '@/lib/actions/admin-auth';
import { createAdminClient } from '@/lib/supabase/admin';

export async function cancelFreeOrder(transactionId: string) {
  return withAdminAuth(async ({ user }) => {
    if (!z.uuid().safeParse(transactionId).success) return { success: false };
    const { data, error } = await createAdminClient().rpc('cancel_free_order', { p_transaction_id: transactionId, p_admin_id: user.id });
    return { success: !error && data === true };
  }, { mutating: true });
}
