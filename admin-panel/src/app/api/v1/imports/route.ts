/**
 * History import API v1 — batches.
 *
 * GET  /api/v1/imports — cursor list of batches, newest first (imports:read)
 * POST /api/v1/imports — open a batch { source_system, label? } → 201 { id, status: 'open', … } (imports:write)
 *
 * A batch is opened with its audit entry (create_import_batch); items are added with POST /imports/{id}/items.
 * @see src/lib/imports/api.ts
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W417: import API)
 */
import { NextRequest } from 'next/server';
import {
  API_SCOPES, apiError, authenticate, handleApiError, handleCorsPreFlight, jsonResponse, parseJsonBody, successResponse,
} from '@/lib/api';
import { applyCursorToQuery, createPaginationResponse, parseLimit, validateCursor } from '@/lib/api/pagination';
import { importBatchCreateSchema } from '@/lib/imports/api';
import { createAdminClient } from '@/lib/supabase/admin';

const BATCH_FIELDS = 'id, source_system, label, status, created_at, completed_at, reverted_at';

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

export async function GET(request: NextRequest) {
  try {
    await authenticate(request, [API_SCOPES.IMPORTS_READ]);
    const { searchParams } = request.nextUrl;
    const cursor = searchParams.get('cursor');
    const limit = parseLimit(searchParams.get('limit'));
    const cursorError = validateCursor(cursor);
    if (cursorError) return apiError(request, 'INVALID_INPUT', cursorError);
    const admin = createAdminClient();
    const query = applyCursorToQuery(admin.from('import_batches').select(BATCH_FIELDS), cursor, 'created_at', 'desc');
    const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1);
    if (error) {
      console.error('[v1/imports] List failed:', error.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch import batches');
    }
    const { items, pagination } = createPaginationResponse((data ?? []) as Record<string, unknown>[], limit, 'created_at', 'desc', cursor);
    return jsonResponse(successResponse(items, pagination), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticate(request, [API_SCOPES.IMPORTS_WRITE]);
    const parsed = importBatchCreateSchema.safeParse(await parseJsonBody<unknown>(request));
    if (!parsed.success) return apiError(request, 'VALIDATION_ERROR', 'Invalid request', parsed.error.flatten().fieldErrors as Record<string, string[]>);
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('create_import_batch', {
      p_source_system: parsed.data.source_system, p_created_by: auth.admin.userId,
      ...(parsed.data.label ? { p_label: parsed.data.label } : {}),
      ...(auth.method === 'api_key' ? { p_api_key_id: auth.apiKey.id } : {}),
    });
    if (error || !data) {
      console.error('[v1/imports] Create failed:', error?.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to open the import batch');
    }
    const batch = data as Record<string, unknown>;
    return jsonResponse(successResponse({
      id: batch.id, source_system: batch.source_system, label: batch.label, status: batch.status,
      created_at: batch.created_at, completed_at: batch.completed_at, reverted_at: batch.reverted_at,
    }), request, 201);
  } catch (error) {
    return handleApiError(error, request);
  }
}
