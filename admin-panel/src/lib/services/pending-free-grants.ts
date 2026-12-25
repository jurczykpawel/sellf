import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';
import { prepareFreeGrantRequest } from '@/lib/services/free-grant-context';
import { grantFreeProductAccess } from '@/lib/services/free-product-access';
import { claimEventRegistration } from '@/lib/services/free-event-order';

/**
 * Pending free-product grants.
 *
 * New checkout contexts are durably stored before email, outside the JWT.
 * The caller's own pending requests are granted on later sign-in; legacy
 * app_metadata product markers remain readable for in-flight links.
 *
 * @see supabase/migrations/20260911000000_pending_free_grants.sql
 * @see src/app/[locale]/auth/callback/route.ts
 */

export interface PendingGrantUser {
  id: string;
  email?: string | null;
  app_metadata?: Record<string, unknown>;
}

export interface ClaimPendingFreeGrantsInput {
  /** Client authenticated as `user` — the grant RPC relies on auth.uid(). */
  userClient: SupabaseClient<any, any>;
  user: PendingGrantUser;
  /** Product the post-login redirect grants itself (keeps its success_url / OTO page). */
  skipSlug?: string;
}

interface PendingProductRow {
  product_id: string;
  slug: string;
  request_id?: string | null;
}

const PRODUCT_ACCESS_PATH = /^\/(?:[a-z]{2}\/)?auth\/product-access\/?$/;

export async function queuePendingFreeGrant(email: string, productSlug: string): Promise<void> {
  try {
    const { error } = await createAdminClient().rpc('queue_pending_free_grant', {
      p_email: email,
      p_product_slug: productSlug,
    });
    if (error) console.error('[queuePendingFreeGrant] RPC error:', error.message);
  } catch (err) {
    console.error('[queuePendingFreeGrant] Error:', err instanceof Error ? err.message : 'Unknown error');
  }
}

/** Grants every pending free product; never throws. Returns how many were granted. */
export async function claimPendingFreeGrants({
  userClient,
  user,
  skipSlug,
}: ClaimPendingFreeGrantsInput): Promise<number> {

  let rows: PendingProductRow[];
  try {
    const { data, error } = await userClient.rpc('pending_free_grant_products');
    if (error || !Array.isArray(data)) {
      if (error) console.error('[claimPendingFreeGrants] Lookup error:', error.message);
      return 0;
    }
    rows = data as PendingProductRow[];
  } catch (err) {
    console.error('[claimPendingFreeGrants] Lookup error:', err instanceof Error ? err.message : 'Unknown error');
    return 0;
  }

  const adminClient = createAdminClient();
  let granted = 0;
  const events = await eventProductIds(adminClient, rows);
  for (const row of rows) {
    if (row.slug === skipSlug) continue;
    try {
      if (events.has(row.product_id)) {
        const claimed = await claimEventRegistration(adminClient, { userId: user.id, email: user.email ?? '', productId: row.product_id, ...(row.request_id ? { requestId: row.request_id } : {}) });
        if (claimed.ok) granted += 1;
        continue;
      }
      const result = await grantFreeProductAccess(userClient, adminClient, {
        product: { id: row.product_id, slug: row.slug },
        user: { id: user.id, email: user.email ?? '' },
        ...(row.request_id ? { grantRequestId: row.request_id } : {}),
      });
      if (result.accessGranted) granted += 1;
    } catch (err) {
      console.error('[claimPendingFreeGrants] Grant error:', err instanceof Error ? err.message : 'Unknown error');
    }
  }
  return granted;
}

/** Which of the waiting products are events: those are claimed as registrations. */
async function eventProductIds(db: ReturnType<typeof createAdminClient>, rows: PendingProductRow[]): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  try {
    const { data } = await db.from('products').select('id').in('id', rows.map(row => row.product_id)).eq('event_mode', true);
    return new Set((data ?? []).map(product => product.id));
  } catch (err) {
    console.error('[claimPendingFreeGrants] Product lookup error:', err instanceof Error ? err.message : 'Unknown error');
    return new Set();
  }
}

/**
 * A free claim started with an external sign-in knows no address before the visitor leaves: the request of the
 * clicked product is saved for the signed-in address and carried in the link.
 */
export async function attachFreeGrantRequest(path: string, email: string, clickedSlug: string | undefined): Promise<string> {
  const slug = productSlugHandledByRedirect(path);
  if (!slug || slug !== clickedSlug || /[?&]free_grant=/.test(path)) return path;
  const prepared = await prepareFreeGrantRequest(createAdminClient(), email, slug, {});
  return prepared.ok && prepared.requestId ? `${path}&free_grant=${prepared.requestId}` : path;
}

/** Slug the post-login redirect will grant on its own, if it goes to /auth/product-access. */
export function productSlugHandledByRedirect(redirectPath: string): string | undefined {
  try {
    const url = new URL(redirectPath, 'http://internal.invalid');
    if (!PRODUCT_ACCESS_PATH.test(url.pathname)) return undefined;
    return url.searchParams.get('product') || undefined;
  } catch {
    return undefined;
  }
}
