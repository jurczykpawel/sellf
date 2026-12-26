/**
 * Centralized admin authentication helper for server actions.
 *
 * Replaces the duplicated Pattern B (manual getUser + admin_users query)
 * found across gus-config, currency-config, shop-config, payment, payment-config, etc.
 *
 * Usage:
 *   import { withAdminAuth } from '@/lib/actions/admin-auth';
 *
 *   export async function myAction(input: MyInput): Promise<ActionResponse<MyData>> {
 *     return withAdminAuth(async ({ user, supabase }) => {
 *       // ... business logic ...
 *       return { success: true, data: result };
 *     });
 *   }
 *
 * @see /lib/auth-server.ts — requireAdminApi (throws on failure, for API routes)
 * @see /lib/demo-guard.ts — isDemoMode (checked before auth)
 *
 * Not a `'use server'` module: the wrappers take a function and hand it the service-role client, so
 * they must not be callable from the browser. The action modules that use them carry the directive.
 */

import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isDemoMode, DEMO_MODE_ERROR } from '@/lib/demo-guard';
import type { SupabaseClient, User } from '@supabase/supabase-js';

interface AdminAuthContext {
  user: User;
  supabase: SupabaseClient;
}

/** Context for admin auth -- includes admin client for data queries. */
interface AdminDataContext {
  user: User;
  supabase: SupabaseClient;
  role: 'platform_admin';
  /** Service-role admin client for data queries. */
  dataClient: SupabaseClient;
}

export interface ActionResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  errorCode?: string;
}

export interface AdminAuthOptions {
  /**
   * Set for any action that writes data or triggers a side effect (Stripe
   * call, webhook, email, file write, …). Blocks the call in demo mode
   * before auth even runs — read-only actions leave this unset.
   */
  mutating?: boolean;
}

/**
 * Wraps a server action with admin authentication.
 *
 * 1. In demo mode, blocks `mutating` actions before touching auth
 * 2. Creates Supabase client (cookie-based session)
 * 3. Verifies user is authenticated via getUser()
 * 4. Verifies user is admin via admin_users table
 * 5. Calls the provided function with { user, supabase } context
 * 6. Catches errors and returns generic error response
 *
 * Returns `{ success: false, errorCode: 'UNAUTHORIZED' | 'FORBIDDEN' }` on auth failure,
 * or `{ success: false, errorCode: 'DEMO_MODE' }` when blocked by `options.mutating`.
 */
export async function withAdminAuth<T>(
  fn: (ctx: AdminAuthContext) => Promise<ActionResponse<T>>,
  options?: AdminAuthOptions
): Promise<ActionResponse<T>> {
  if (options?.mutating && isDemoMode()) {
    return {
      success: false,
      error: DEMO_MODE_ERROR,
      errorCode: 'DEMO_MODE',
    };
  }

  try {
    const supabase = await createClient();

    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return {
        success: false,
        error: 'Unauthorized - no user session',
        errorCode: 'UNAUTHORIZED',
      };
    }

    const { data: adminCheck } = await supabase
      .from('admin_users')
      .select('user_id')
      .eq('user_id', user.id)
      .single();

    if (!adminCheck) {
      return {
        success: false,
        error: 'Forbidden - admin access required',
        errorCode: 'FORBIDDEN',
      };
    }

    return await fn({ user, supabase });
  } catch (error) {
    console.error('[withAdminAuth] Unexpected error:', error);
    return {
      success: false,
      error: 'An unexpected error occurred',
      errorCode: 'UNKNOWN_ERROR',
    };
  }
}

/**
 * Wraps a server action with admin authentication and provides a service-role data client.
 * Used by actions that need admin-level DB access (dashboard, analytics, shop-config, etc.).
 */
export async function withAdminClient<T>(
  fn: (ctx: AdminDataContext) => Promise<ActionResponse<T>>,
  options?: AdminAuthOptions
): Promise<ActionResponse<T>> {
  return withAdminAuth(async ({ user, supabase }) => {
    const dataClient = createAdminClient();
    return fn({
      user,
      supabase,
      role: 'platform_admin',
      dataClient: dataClient as unknown as SupabaseClient,
    });
  }, options);
}
