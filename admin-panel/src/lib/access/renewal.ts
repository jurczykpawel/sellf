/** Server-side renewal quote for the confirmed account in the current request. */
import 'server-only';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

const decision = z.union([
  z.object({
    access_id: z.uuid(), access_version: z.number().int(),
    currency: z.string().length(3), unit_price: z.number().positive().max(99999999),
    duration_days: z.number().int().min(1).max(3650),
  }),
  z.object({ reason: z.enum(['unauthenticated', 'no_access', 'active', 'disputed', 'no_source',
    'unavailable', 'disabled', 'sale_ended',
    'free_available', 'payment_pending', 'read_error']) }),
]);

export type AccessRenewalDecision = z.infer<typeof decision>;

export async function getAccessRenewalOffer(productId: string): Promise<AccessRenewalDecision> {
  try {
    const client = await createClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user?.email_confirmed_at) return { reason: 'unauthenticated' };
    return readRenewalOffer(user.id, productId);
  } catch {
    return { reason: 'read_error' };
  }
}

/** Server-only batch reads reuse the account verified at the start of the request. */
export async function readRenewalOffer(userId: string, productId: string, db?: ReturnType<typeof createAdminClient>): Promise<AccessRenewalDecision> {
  try {
    const result = await (db ?? createAdminClient()).rpc('access_renewal_offer', { p_product_id: productId, p_user_id: userId });
    const parsed = decision.safeParse(result.data);
    return !result.error && parsed.success ? parsed.data : { reason: 'read_error' };
  } catch {
    return { reason: 'read_error' };
  }
}
