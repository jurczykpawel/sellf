/**
 * History import API v1 — one batch with its report.
 *
 * GET /api/v1/imports/:id — status, item outcomes per kind, imported orders per currency (minor units), the
 * source date range of the orders and revert_blockers, what a revert would refuse because of (imports:read).
 * A reverted batch has no rows left to count: it answers the report saved when it was reverted
 * (`import_batches.summary.reverted`) with `removed`, what the revert deleted.
 * @see src/lib/imports/api.ts
 * @see supabase/migrations/20261214120000_release_2026_12_2.sql (W417: import_batch_report, W421: import_revert_blockers)
 */
import { NextRequest } from 'next/server';
import { API_SCOPES, apiError, authenticate, handleApiError, handleCorsPreFlight, jsonResponse, successResponse } from '@/lib/api';
import { canReadBuyers } from '@/lib/api/api-keys';
import { createAdminClient } from '@/lib/supabase/admin';
import { validateUUID } from '@/lib/validations/product';

interface RouteParams { params: Promise<{ id: string }> }

/** The report revert_import_batch saved in the summary (with `removed`), or null for a batch reverted without one. */
function revertedReport(summary: unknown): Record<string, unknown> | null {
  const reverted = summary && typeof summary === 'object' ? (summary as Record<string, unknown>).reverted : null;
  return reverted && typeof reverted === 'object' && !Array.isArray(reverted) ? reverted as Record<string, unknown> : null;
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { scopes } = await authenticate(request, [API_SCOPES.IMPORTS_READ]);
    const { id } = await params;
    if (!validateUUID(id).isValid) return apiError(request, 'INVALID_INPUT', 'Invalid import batch ID');
    const admin = createAdminClient();
    const batch = await admin.from('import_batches').select('id, source_system, label, status, created_at, completed_at, reverted_at, summary').eq('id', id).maybeSingle();
    if (batch.error) {
      console.error('[v1/imports/:id] Read failed:', batch.error.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch the import batch');
    }
    if (!batch.data) return apiError(request, 'NOT_FOUND', 'Import batch not found');
    const { summary, ...fields } = batch.data;
    const saved = revertedReport(summary);
    if (fields.status === 'reverted' && saved) {
      return jsonResponse(successResponse({ ...fields, ...saved, revert_blockers: [] }), request);
    }
    const [report, blockers] = await Promise.all([
      admin.rpc('import_batch_report', { p_batch: id }),
      fields.status === 'reverted' ? Promise.resolve({ data: [], error: null }) : admin.rpc('import_revert_blockers', { p_batch: id }),
    ]);
    if (report.error || blockers.error) {
      console.error('[v1/imports/:id] Report failed:', (report.error ?? blockers.error)?.message);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch the import report');
    }
    const revertBlockers = canReadBuyers(scopes) ? blockers.data
      : (blockers.data as Record<string, unknown>[]).map(blocker => Object.fromEntries(Object.entries(blocker).filter(([key]) => key !== 'email')));
    return jsonResponse(successResponse({ ...fields, ...(report.data as Record<string, unknown>), revert_blockers: revertBlockers }), request);
  } catch (error) {
    return handleApiError(error, request);
  }
}
