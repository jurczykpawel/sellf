import type { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { apiError } from '@/lib/api/middleware';

export async function staleProductResponse(request: NextRequest, client: SupabaseClient, productId: string): Promise<NextResponse> {
  const { data } = await client.from('products').select('updated_at').eq('id', productId).maybeSingle();
  return apiError(request, 'CONFLICT', 'Product changed', { reason: ['stale_product'], ...(data ? { updated_at: [data.updated_at] } : {}) });
}

/** The answer for a database refusal of a product version, or null when the error is about something else. */
export async function productVersionError(
  request: NextRequest,
  client: SupabaseClient,
  productId: string,
  { details }: { details?: string | null },
): Promise<NextResponse | null> {
  if (details === 'stale_product') return staleProductResponse(request, client, productId);
  if (details === 'version_required') {
    return apiError(request, 'VALIDATION_ERROR', 'The content of a course changes only with a version', { expected_updated_at: ['required'] });
  }
  return null;
}
