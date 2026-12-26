/** Shared payment-list and CSV search semantics.
 * @see src/app/api/v1/payments/route.ts
 * @see src/app/api/v1/payments/export/route.ts
 */
import { z } from 'zod';
import type { Database } from '@/types/database';
import type { SupabaseClient } from '@supabase/supabase-js';

export const VALID_PAYMENT_STATUSES = ['pending', 'completed', 'refunded', 'partially_refunded', 'disputed', 'abandoned', 'awaiting_payment', 'cancelled'];

/** Payment date filters (list, CSV export, OpenAPI): an ISO 8601 date or a date-time with Z or an offset. */
export const paymentDateSchema = z.union([z.iso.date(), z.iso.datetime({ offset: true })])
  .describe('ISO 8601 date (2026-12-01) or date-time with Z or an offset (2026-12-01T10:00:00Z); a date as date_to includes that whole day (UTC)');

interface CreatedAtRangeQuery<Q> { gte(column: string, value: string): Q; lt(column: string, value: string): Q; lte(column: string, value: string): Q }

/** Applies validated date_from / date_to: a date is a whole UTC day, so date_to as a date ends before the next day. */
export function applyPaymentDateRange<Q extends CreatedAtRangeQuery<Q>>(query: Q, dateFrom?: string | null, dateTo?: string | null): Q {
  let ranged = query;
  if (dateFrom) ranged = ranged.gte('created_at', new Date(dateFrom).toISOString());
  if (dateTo && z.iso.date().safeParse(dateTo).success) {
    const nextDay = new Date(dateTo);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    ranged = ranged.lt('created_at', nextDay.toISOString());
  } else if (dateTo) {
    ranged = ranged.lte('created_at', new Date(dateTo).toISOString());
  }
  return ranged;
}

/** Order number typed as `1300` or `#1300`; null for anything else (or beyond bigint-safe range). */
/** Body of POST /api/v1/payments/export; also documents it in OpenAPI. */
export const exportFiltersSchema = z.object({
  status: z.string().optional().describe("'all' (default) or one payment status"),
  searchTerm: z.string().max(200).optional(),
  search: z.string().max(200).optional().describe('Free-text payment search'),
  product_id: z.uuid().optional(),
  date_from: paymentDateSchema.optional(),
  date_to: paymentDateSchema.optional(),
  dateRange: z.string().refine(value => value === 'all' || (/^\d+$/.test(value) && Number(value) > 0 && Number(value) <= 3650)).optional().describe("'all' or a number of days (1-3650)"),
});

export function parseOrderNumberQuery(search: string): number | null {
  const match = /^#?(\d{1,15})$/.exec(search.trim());
  return match ? Number(match[1]) : null;
}

/** Uses a POST body for literal text; the result remains filterable as a transaction table. */
export function paymentSearchQuery(supabase: SupabaseClient<Database>, search: string) {
  // PostgREST exposes computed fields on both table and SETOF reads.
  // The generated schema only lists them under Functions.
  type Row = Database['public']['Tables']['payment_transactions']['Row'] & { is_test_payment: boolean };
  type Reads = Database & { public: {
    Tables: { payment_transactions: { Row: Row } };
    Functions: { search_payment_transactions: { Returns: Row[] } };
  } };
  const db = supabase as SupabaseClient<Reads>;
  return search ? db.rpc('search_payment_transactions', { p_search: search }) : db.from('payment_transactions');
}
