import { z } from 'zod';
import { authenticate, API_SCOPES, jsonResponse, successResponse, apiError, handleApiError, handleCorsPreFlight } from '@/lib/api';
import { requestInvoice } from '@/lib/invoicing/request';
import type { NextRequest } from 'next/server';

export const OPTIONS = handleCorsPreFlight;
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authenticate(request, [API_SCOPES.PAYMENTS_WRITE]);
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return apiError(request, 'VALIDATION_ERROR', 'Invalid payment ID');
    const result = await requestInvoice(auth.supabase, auth.admin.userId, id, auth.method === 'api_key' ? auth.apiKey.id : undefined);
    if (result.success) return jsonResponse(successResponse({ number: result.number ?? null, view_url: result.viewUrl ?? null }), request);
    if (result.reason === 'missing') return apiError(request, 'NOT_FOUND', 'Payment not found');
    if (result.reason === 'busy') return apiError(request, 'CONFLICT', 'Invoice issuance in progress');
    if (result.reason === 'unconfigured' || result.error === 'Invoice provider not configured') return apiError(request, 'SERVICE_UNAVAILABLE', 'Invoice provider not configured');
    return apiError(request, result.reason === 'audit' ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR', result.error ?? 'Invoice unavailable');
  } catch (error) { return handleApiError(error, request); }
}
