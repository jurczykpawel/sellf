/**
 * POST resets the count of units sold at the sale price, so the sale limit starts again.
 * The count and its audit entry change together in `reset_sale_quantity_sold`.
 * Responses use the `{ data }` / `{ error: { code, message } }` envelope of the panel API client.
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (W393b)
 * @see src/components/ProductFormModal/hooks/useProductForm.ts
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAdminApi } from '@/lib/auth-server';

interface RouteParams { params: Promise<{ id: string }> }

function fail(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) return fail('INVALID_INPUT', 'Invalid product id', 400);
  try {
    const { user } = await requireAdminApi(await createClient(), request);
    const { data, error } = await createAdminClient().rpc('reset_sale_quantity_sold', { p_product_id: parsed.data, p_performed_by: user.id });
    if (error?.code === 'P0002') return fail('NOT_FOUND', 'Product not found', 404);
    if (error) {
      console.error('[sale-counter] Error:', error.message);
      return fail('INTERNAL_ERROR', 'Failed to reset the counter', 500);
    }
    return NextResponse.json({ data: { previous: data, sale_quantity_sold: 0 } });
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') return fail('UNAUTHORIZED', 'Unauthorized', 401);
    if (error instanceof Error && error.message === 'Forbidden') return fail('FORBIDDEN', 'Admin access required', 403);
    console.error('[sale-counter] Error:', error instanceof Error ? error.message : 'Unknown error');
    return fail('INTERNAL_ERROR', 'Failed to reset the counter', 500);
  }
}
