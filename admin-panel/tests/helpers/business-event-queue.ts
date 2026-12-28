import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Puts this product's undelivered events at the front of the shared queue. The cron takes 100 events per run,
 * oldest first, so events left by other suites would otherwise be delivered before the test's own.
 */
export async function moveEventsToQueueFront(db: SupabaseClient, productId: string): Promise<void> {
  await db.from('business_events').update({ next_attempt_at: '2000-01-01T00:00:00Z' })
    .eq('product_id', productId).is('dispatched_at', null).throwOnError();
}
