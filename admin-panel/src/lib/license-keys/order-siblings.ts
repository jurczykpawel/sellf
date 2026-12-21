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

/** Names of the products whose active licenses a revoke of this order would turn off (the license itself included). */
export function activeProductNamesOfOrder(
  orderId: string,
  activeOfOrders: readonly { order_id: string; product_name?: string | null; products?: { name: string } | null }[],
): string[] {
  return [...new Set(activeOfOrders.filter(row => row.order_id === orderId).map(row => row.products?.name ?? row.product_name ?? '—'))];
}
