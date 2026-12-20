/** A bundle granted by hand. @see supabase/migrations/20261220120000_release_2026_12_4.sql */
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

export interface FailedComponent { product_id: string; name: string }

/**
 * Components of the bundle the grant did not give (each failure is in admin_actions): a given one is
 * linked to the bundle access in bundle_manual_components. Empty for a product that is not a bundle.
 * The grant is committed, so a failed read is logged and reports nothing.
 */
export async function failedBundleComponents(db: SupabaseClient<Database>, bundleId: string, bundleAccessId: string): Promise<FailedComponent[]> {
  const [items, linked] = await Promise.all([
    db.from('bundle_items').select('component_product_id, component:products!component_product_id(name)').eq('bundle_product_id', bundleId),
    db.from('bundle_manual_components').select('component:user_product_access!component_access_id(product_id)').eq('bundle_access_id', bundleAccessId),
  ]);
  if (items.error || linked.error) {
    console.error('Error reading granted bundle components:', items.error ?? linked.error);
    return [];
  }
  const given = new Set(linked.data.map(row => row.component?.product_id));
  return items.data.filter(item => !given.has(item.component_product_id))
    .map(item => ({ product_id: item.component_product_id, name: item.component?.name ?? item.component_product_id }));
}
