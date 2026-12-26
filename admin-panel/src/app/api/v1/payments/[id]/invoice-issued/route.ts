/** External invoice issued for a transfer order: the order is held without expiry. @see lib/orders/bank-transfer-admin.ts */
import { authenticate, API_SCOPES, parseJsonBody, jsonResponse, successResponse, apiError, handleApiError, handleCorsPreFlight } from '@/lib/api';
import { operateTransfer } from '@/lib/orders/bank-transfer-admin';
import type { NextRequest } from 'next/server';
export const OPTIONS = handleCorsPreFlight;
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authenticate(request, [API_SCOPES.PAYMENTS_WRITE]);
    const { id } = await params;
    const body = await parseJsonBody<Record<string, unknown>>(request, { allowEmpty: true });
    const result = await operateTransfer(auth.supabase, auth.admin.userId, id, { ...body, action: 'invoice-issued' },
      auth.method === 'api_key' ? auth.apiKey.id : undefined);
    return result.success ? jsonResponse(successResponse(result), request) : apiError(request, 'VALIDATION_ERROR', result.error!, result.details);
  } catch (error) { return handleApiError(error, request); }
}
