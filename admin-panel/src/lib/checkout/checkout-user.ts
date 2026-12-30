/** Checkout can proceed as a guest only when the account lookup has a definite answer. */
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import type { User } from '@supabase/supabase-js';
import type { createClient } from '@/lib/supabase/server';

/** null is a guest, undefined means the buyer could not be determined. */
export async function checkoutUser(client: Awaited<ReturnType<typeof createClient>>): Promise<User | null | undefined> {
  try {
    const { data, error } = await client.auth.getUser();
    if (!error) return data.user;
    if (!isAuthRetryableFetchError(error) && [400, 401, 403, 404].includes(error.status ?? 0)) return null;
  } catch { /* The account service is unavailable. */ }
  return undefined;
}
