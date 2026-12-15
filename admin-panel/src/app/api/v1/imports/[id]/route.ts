/**
 * History import API v1 — one batch with its report.
 *
 * GET /api/v1/imports/:id — status, item outcomes per kind, imported orders per currency (minor units) and the
 * source date range of the orders (imports:read).
 * @see src/lib/imports/api.ts
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W417: import_batch_report)
 */
import { NextRequest } from 'next/server';
import { API_SCOPES, apiError, authenticate, handleApiError, handleCorsPreFlight, jsonResponse, successResponse } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';
import { validateUUID } from '@/lib/validations/product';

interface RouteParams { params: Promise<{ id: string }> }

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    await authenticate(request, [API_SCOPES.IMPORTS_READ]);
    const { id } = await params;
    if (!validateUUID(id).isValid) return apiError(request, 'INVALID_INPUT', 'Invalid import batch ID');
    const admin = createAdminClient();
    const batch = await admin.from('import_batches').select('id, source_system, label, status, created_at, completed_at, reverted_at').eq('id', id).maybeSingle();
    if (batch.error) {
      console.error('[v1/imports/:id] Read failed:', batch.error.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch the import batch');
    }
    if (!batch.data) return apiError(request, 'NOT_FOUND', 'Import batch not found');
    const report = await admin.rpc('import_batch_report', { p_batch: id });
    if (report.error) {
      console.error('[v1/imports/:id] Report failed:', report.error.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch the import report');
    }
    return jsonResponse(successResponse({ ...batch.data, ...(report.data as Record<string, unknown>) }), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}
