/**
 * A license token carries the order id, not the license id, so revoking one license disables every
 * license of that order (issue #137). Counts the OTHER not-yet-revoked licenses a revoke would also disable.
 */
export function otherActiveLicensesOfOrder(
  license: { order_id: string; revoked_at: string | null },
  activeOfOrders: readonly { order_id: string }[],
): number {
  const active = activeOfOrders.filter(row => row.order_id === license.order_id).length;
  return Math.max(0, active - (license.revoked_at ? 0 : 1));
}
