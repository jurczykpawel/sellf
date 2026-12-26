/**
 * History import API v1 — revert a batch.
 *
 * POST /api/v1/imports/:id/revert — removes everything the batch wrote in one transaction (revert_import_batch),
 * then deletes the accounts it created that hold nothing else (imports:write). While anything was built on the batch
 * (refund, invoice, dispute, license, changed order or access, an account that signed in) the answer is 409 with
 * details.blockers and nothing changes. A reverted batch only retries deleting its accounts. Sends no event.
 * @see src/lib/imports/api.ts
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W421: revert_import_batch)
 */
import { NextRequest } from 'next/server';
import { API_SCOPES, apiError, authenticate, handleApiError, handleCorsPreFlight, jsonResponse, successResponse } from '@/lib/api';
import { visibleRevertBlockers } from '@/lib/api/api-keys';
import { deleteImportAccounts } from '@/lib/imports/api';
import { createAdminClient } from '@/lib/supabase/admin';
import { validateUUID } from '@/lib/validations/product';
import type { ImportBatchAccount } from '@/lib/imports/api';

interface RouteParams { params: Promise<{ id: string }> }

interface RevertResult {
  batch: Record<string, unknown>;
  reverted: boolean;
  already_reverted: boolean;
  blockers: unknown[];
  removed?: Record<string, number>;
  accounts?: ImportBatchAccount[];
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.IMPORTS_WRITE]);
    const { id } = await params;
    if (!validateUUID(id).isValid) return apiError(request, 'INVALID_INPUT', 'Invalid import batch ID');
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('revert_import_batch', { p_batch: id, p_actor: auth.admin.userId });
    if (error || !data) {
      if (error?.message.includes('batch_not_found')) return apiError(request, 'NOT_FOUND', 'Import batch not found');
      console.error('[v1/imports/:id/revert] Revert failed:', error?.code, error?.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to revert the import batch; nothing was changed');
    }
    const result = data as unknown as RevertResult;
    if (!result.reverted) {
      return jsonResponse({ error: { code: 'CONFLICT', message: 'Something was built on this import batch since it was imported; nothing was changed',
        details: { reason: ['batch_has_blockers'], blockers: visibleRevertBlockers(auth.scopes, result.blockers) } } }, request, 409);
    }
    const accounts = await deleteImportAccounts(admin, result.accounts ?? []);
    const batch = result.batch;
    return jsonResponse(successResponse({
      id: batch.id, source_system: batch.source_system, label: batch.label, status: batch.status,
      created_at: batch.created_at, completed_at: batch.completed_at, reverted_at: batch.reverted_at,
      already_reverted: result.already_reverted, removed: result.removed ?? null, accounts,
    }), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}
