/**
 * useOrderBumps Hook
 *
 * Custom hook for fetching order bump configuration for a product.
 * Returns an array of all active bumps (supports multi-bump).
 */

import { useCallback, useEffect, useState } from 'react';
import { isLeavingPage } from '@/lib/page-lifecycle';
import type { OrderBumpWithProduct } from '@/types/order-bump';

/** An add-on as shown: `offerEndsAt` while its special price is counting down. */
export type ShownOrderBump = OrderBumpWithProduct & { offerEndsAt?: number };
type FetchedOrderBump = OrderBumpWithProduct & { offer_seconds_left?: number };

/** `enabled` false keeps add-ons unshown, so their countdown does not start. */
export function useOrderBumps(productId: string, enabled = true) {
  const [orderBumps, setOrderBumps] = useState<ShownOrderBump[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchOrderBumps() {
      if (!productId || !enabled) {
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError(null);

        const url = `/api/order-bumps?productId=${productId}`;
        const response = await fetch(url, {
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        if (!response.ok) {
          throw new Error('Failed to fetch order bumps');
        }

        const data = await response.json();

        if (controller.signal.aborted) return;

        if (data && data.length > 0) {
          const receivedAt = Date.now();
          setOrderBumps((data as FetchedOrderBump[]).map(({ offer_seconds_left: left, ...bump }) =>
            left === undefined ? bump : { ...bump, offerEndsAt: receivedAt + left * 1000 }));
        } else {
          setOrderBumps([]);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (!isLeavingPage()) console.error('Error fetching order bumps:', err);
        setError(err instanceof Error ? err.message : 'Unknown error');
        setOrderBumps([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    fetchOrderBumps();

    return () => controller.abort();
  }, [productId, enabled]);

  // The special price of these add-ons (bump product ids) is over: show and count the regular one.
  const endOffers = useCallback((bumpProductIds: string[]) => setOrderBumps(current => {
    const ends = (bump: ShownOrderBump) => bump.offerEndsAt !== undefined && bumpProductIds.includes(bump.bump_product_id);
    return current.some(ends) ? current.map(bump => ends(bump)
      ? { ...bump, bump_price: bump.original_price, urgency_duration_minutes: null, offerEndsAt: undefined } : bump) : current;
  }), []);

  useEffect(() => {
    const counting = orderBumps.filter(bump => bump.offerEndsAt !== undefined);
    if (!counting.length) return;
    const next = Math.min(...counting.map(bump => bump.offerEndsAt!));
    const timer = setTimeout(() => endOffers(counting.filter(bump => bump.offerEndsAt! <= Date.now()).map(bump => bump.bump_product_id)),
      Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [orderBumps, endOffers]);

  return { orderBumps, loading, error, endOffers };
}
