/**
 * Where an imported order came from: the previous shop's system, the gateway that took the payment there and the
 * order's number in that shop (`payment_transactions.source_system/source_gateway/source_ref`), and how the panel
 * names it: "Import · woocommerce · przelewy24 · #4512".
 * @see src/components/admin/PaymentTransactionsTable.tsx
 * @see src/components/admin/OrdersTable.tsx
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W412: import provenance)
 */

export interface ImportOrigin {
  system: string;
  gateway: string | null;
  ref: string;
}

interface ImportOriginColumns {
  source_system?: string | null;
  source_gateway?: string | null;
  source_ref?: string | null;
}

/** The origin of an imported order; null for an order placed in Sellf (no source number). */
export function importOrigin(row: ImportOriginColumns): ImportOrigin | null {
  if (!row.source_system || !row.source_ref) return null;
  return { system: row.source_system, gateway: row.source_gateway || null, ref: row.source_ref };
}

/** "Import · woocommerce · przelewy24 · #4512"; the gateway is left out when the source did not name one. */
export function formatImportOrigin(origin: ImportOrigin, importWord: string): string {
  return [importWord, origin.system, origin.gateway, `#${origin.ref}`].filter(Boolean).join(' · ');
}
