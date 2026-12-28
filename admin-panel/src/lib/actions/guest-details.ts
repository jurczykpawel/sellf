'use server'

import { createClient } from '@/lib/supabase/server'
import { isDemoMode, DEMO_MODE_ERROR } from '@/lib/demo-guard'

/** The signed-in buyer confirms or rejects the details of their guest order; the database picks the account. */
export async function decideGuestDetails(confirm: boolean): Promise<{ error?: string }> {
  if (isDemoMode()) return { error: DEMO_MODE_ERROR }
  if (typeof confirm !== 'boolean') return { error: 'Invalid input' }
  const supabase = await createClient()
  const { error } = await supabase.rpc('decide_guest_details', { p_confirm: confirm })
  if (error) {
    console.error('[guest-details] not decided:', error.message)
    return { error: 'Failed to save' }
  }
  return {}
}
