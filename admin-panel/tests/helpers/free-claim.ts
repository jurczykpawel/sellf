import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * A free claim the way the app makes it: the server names the signed-in account to grant_free_for_user
 * (the claim functions themselves are closed to accounts). A client without a session calls the
 * database directly and is refused there.
 */
export async function claimAs(client: SupabaseClient<any, any, any>, args: Record<string, unknown>) {
  const { data: { session } } = await client.auth.getSession();
  if (!session) return client.rpc('grant_free_product_access', args as never);
  const server = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  return server.rpc('grant_free_for_user', { p_user_id: session.user.id, product_slug_param: args.product_slug_param, coupon_code_param: args.coupon_code_param ?? null });
}
