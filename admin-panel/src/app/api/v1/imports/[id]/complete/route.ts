/**
 * History import API v1 — complete a batch.
 *
 * POST /api/v1/imports/:id/complete — closes an open batch with its summary and queues one import.completed
 * (imports:write). A completed batch answers 200 as it is, without a second event; a reverted one 409.
 * @see src/lib/imports/api.ts
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W421: complete_import_batch)
 */
import { NextRequest } from 'next/server';
import { API_SCOPES, apiError, authenticate, handleApiError, handleCorsPreFlight, jsonResponse, successResponse } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';
import { validateUUID } from '@/lib/validations/product';

interface RouteParams { params: Promise<{ id: string }> }

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.IMPORTS_WRITE]);
    const { id } = await params;
    if (!validateUUID(id).isValid) return apiError(request, 'INVALID_INPUT', 'Invalid import batch ID');
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('complete_import_batch', { p_batch: id, p_actor: auth.admin.userId });
    if (error || !data) {
      if (error?.message.includes('batch_not_found')) return apiError(request, 'NOT_FOUND', 'Import batch not found');
      if (error?.message.includes('batch_reverted')) return apiError(request, 'CONFLICT', 'The import batch was reverted', { reason: ['batch_reverted'] });
      console.error('[v1/imports/:id/complete] Complete failed:', error?.code, error?.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to complete the import batch');
    }
    const batch = data as Record<string, unknown>;
    return jsonResponse(successResponse({
      id: batch.id, source_system: batch.source_system, label: batch.label, status: batch.status,
      created_at: batch.created_at, completed_at: batch.completed_at, reverted_at: batch.reverted_at, summary: batch.summary,
    }), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}
