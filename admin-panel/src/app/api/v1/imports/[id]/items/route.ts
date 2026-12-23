/**
 * History import API v1 — items of a batch.
 *
 * POST /api/v1/imports/:id/items[?dry_run=true] — 1–100 items (customer | order | access) → per-item results (imports:write)
 * GET  /api/v1/imports/:id/items?outcome=&kind=&cursor=&limit= — recorded item results (imports:read)
 *
 * POST: every item is checked here first (schema; an order's module values and custom answers with the
 * checkout's schemas), accounts missing for the e-mails are created without mail (not in a dry run), then
 * import_history_items stores the batch in one transaction, repeated on deadlock. A refused item is recorded
 * invalid with its code and never stops the others.
 * @see src/lib/imports/api.ts
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W415: import RPC, W417: import API)
 */
import { NextRequest } from 'next/server';
import {
  API_SCOPES, apiError, authenticate, handleApiError, handleCorsPreFlight, jsonResponse, parseJsonBody, successResponse,
} from '@/lib/api';
import {
  accountsToEnsure, callImportHistoryItems, decodeItemsCursor, encodeItemsCursor, ensureImportAccounts, findMissingAccounts,
  importItemsEnvelopeSchema, mainProductRefs, mergeImportResults, prepareImportItems,
} from '@/lib/imports/api';
import { parseLimit } from '@/lib/api/pagination';
import { createAdminClient } from '@/lib/supabase/admin';
import { validateUUID } from '@/lib/validations/product';
import type { ImportOrderProduct } from '@/lib/imports/order-details';

interface RouteParams { params: Promise<{ id: string }> }

const OUTCOMES = ['created', 'unchanged', 'conflict', 'invalid'];
const KINDS = ['customer', 'order', 'access'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    await authenticate(request, [API_SCOPES.IMPORTS_READ]);
    const { id } = await params;
    if (!validateUUID(id).isValid) return apiError(request, 'INVALID_INPUT', 'Invalid import batch ID');
    const { searchParams } = request.nextUrl;
    const outcome = searchParams.get('outcome');
    const kind = searchParams.get('kind');
    const cursor = searchParams.get('cursor');
    const limit = parseLimit(searchParams.get('limit'));
    if (outcome && !OUTCOMES.includes(outcome)) return apiError(request, 'INVALID_INPUT', `Invalid outcome. Valid values: ${OUTCOMES.join(', ')}`);
    if (kind && !KINDS.includes(kind)) return apiError(request, 'INVALID_INPUT', `Invalid kind. Valid values: ${KINDS.join(', ')}`);
    const after = cursor ? decodeItemsCursor(cursor) : 0;
    if (after === null) return apiError(request, 'INVALID_INPUT', 'Invalid cursor format');

    const admin = createAdminClient();
    const batch = await admin.from('import_batches').select('id').eq('id', id).maybeSingle();
    if (batch.error) return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch the import batch');
    if (!batch.data) return apiError(request, 'NOT_FOUND', 'Import batch not found');
    let query = admin.from('import_items').select('id, kind, ref:source_ref, outcome, target_id, error_code, created_at').eq('batch_id', id).gt('id', after);
    if (outcome) query = query.eq('outcome', outcome);
    if (kind) query = query.eq('kind', kind);
    const { data, error } = await query.order('id', { ascending: true }).limit(limit + 1);
    if (error) {
      console.error('[v1/imports/:id/items] List failed:', error.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch import items');
    }
    const rows = data ?? [];
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? encodeItemsCursor(page[page.length - 1].id) : null;
    return jsonResponse(successResponse(page, { cursor, next_cursor: nextCursor, has_more: hasMore, limit }), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.IMPORTS_WRITE]);
    const { id } = await params;
    if (!validateUUID(id).isValid) return apiError(request, 'INVALID_INPUT', 'Invalid import batch ID');
    const dryRunParam = request.nextUrl.searchParams.get('dry_run');
    if (dryRunParam !== null && dryRunParam !== 'true' && dryRunParam !== 'false') return apiError(request, 'INVALID_INPUT', 'dry_run must be true or false');
    const dryRun = dryRunParam === 'true';
    const envelope = importItemsEnvelopeSchema.safeParse(await parseJsonBody<unknown>(request));
    if (!envelope.success) {
      return apiError(request, 'VALIDATION_ERROR', 'Send 1 to 100 items: { "items": [ … ] }', envelope.error.flatten().fieldErrors as Record<string, string[]>);
    }

    const admin = createAdminClient();
    const batch = await admin.from('import_batches').select('id, source_system, status').eq('id', id).maybeSingle();
    if (batch.error) return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch the import batch');
    if (!batch.data) return apiError(request, 'NOT_FOUND', 'Import batch not found');
    if (batch.data.status !== 'open') return apiError(request, 'CONFLICT', 'The import batch is not open', { reason: ['batch_not_open'] });

    const products = await loadMainProducts(admin, mainProductRefs(envelope.data.items));
    if (!products) return apiError(request, 'INTERNAL_ERROR', 'Failed to read products');
    const prepared = prepareImportItems(envelope.data.items, products);
    const accounts = accountsToEnsure(prepared.items, prepared.rejections);
    const created = dryRun ? new Set<string>() : await ensureImportAccounts(admin, accounts, batch.data);
    const missing = dryRun ? await findMissingAccounts(admin, accounts) : new Set<string>();

    const { data, error } = await callImportHistoryItems(admin, { batch: id, items: prepared.items, rejections: prepared.rejections, dryRun,
      actor: auth.admin.userId, apiKeyId: auth.method === 'api_key' ? auth.apiKey.id : undefined });
    if (error || !data) {
      if (error?.message.includes('batch_not_found')) return apiError(request, 'NOT_FOUND', 'Import batch not found');
      if (error?.message.includes('batch_not_open')) return apiError(request, 'CONFLICT', 'The import batch is not open', { reason: ['batch_not_open'] });
      console.error('[v1/imports/:id/items] Import failed:', error?.code, error?.message);
      return apiError(request, 'INTERNAL_ERROR', 'The import failed; nothing from this request was stored. Repeat it.');
    }
    return jsonResponse(successResponse(mergeImportResults(data, prepared, { created, missing })), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}

/** Checkout configuration of the main products, keyed by the UUID or slug the items use. Null on a read error. */
async function loadMainProducts(admin: ReturnType<typeof createAdminClient>, refs: string[]): Promise<Map<string, ImportOrderProduct> | null> {
  const map = new Map<string, ImportOrderProduct>();
  const ids = refs.filter(ref => UUID_PATTERN.test(ref)).map(ref => ref.toLowerCase());
  const slugs = refs.filter(ref => !UUID_PATTERN.test(ref));
  for (const [column, values] of [['id', ids], ['slug', slugs]] as const) {
    if (!values.length) continue;
    const { data, error } = await admin.from('products').select('id, slug, checkout_profile, custom_checkout_fields').in(column, values);
    if (error) {
      console.error('[v1/imports/:id/items] Product read failed:', error.message);
      return null;
    }
    for (const row of data ?? []) map.set(column === 'id' ? row.id : row.slug, row);
  }
  return map;
}
