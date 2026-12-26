import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * After a sign-in: a shop without an administrator gets one (SELLF_ADMIN_EMAIL, or without it the
 * account confirmed first). The database decides; a failure is logged and the sign-in goes on.
 */
export async function claimFirstAdmin(userId: string): Promise<void> {
  try {
    const { error } = await createAdminClient().rpc('claim_first_admin', {
      p_user_id: userId,
      p_admin_email: process.env.SELLF_ADMIN_EMAIL ?? '',
    })
    if (error) console.error('[first-admin] not assigned:', error.message)
  } catch (error) {
    console.error('[first-admin] not assigned:', error instanceof Error ? error.message : error)
  }
}
