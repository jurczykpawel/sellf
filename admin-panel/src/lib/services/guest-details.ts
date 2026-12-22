import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface GuestDetails {
  details: Partial<Record<'full_name' | 'first_name' | 'last_name' | 'company_name' | 'tax_id' | 'address_line1' | 'city' | 'zip_code' | 'country', string>>
  ordered_at: string
}

/** The signed-in buyer's waiting guest order details, or null. */
export async function getGuestDetails(supabase: SupabaseClient): Promise<GuestDetails | null> {
  const { data, error } = await supabase.rpc('get_guest_details')
  if (error) console.error('[guest-details] not read:', error.message)
  return (data as GuestDetails | null) ?? null
}

/** True once per account: waiting details whose confirmation screen was not shown yet. Never stops a sign-in. */
export async function takeGuestDetailsScreen(supabase: SupabaseClient): Promise<boolean> {
  try {
    const { data } = await supabase.rpc('take_guest_details_screen')
    return data === true
  } catch (error) {
    console.error('[guest-details] not read:', error instanceof Error ? error.message : error)
    return false
  }
}
