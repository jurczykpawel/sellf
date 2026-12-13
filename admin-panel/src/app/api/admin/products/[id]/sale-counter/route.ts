/**
 * POST resets the count of units sold at the sale price, so the sale limit starts again.
 * The count and its audit entry change together in `reset_sale_quantity_sold`.
 * @see supabase/migrations/20261212190000_release_2026_12_1.sql (W393b)
 * @see src/components/ProductFormModal/sections/SalePriceSection.tsx
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAdminApi } from '@/lib/auth-server';

interface RouteParams { params: Promise<{ id: string }> }

export async function POST(request: NextRequest, { params }: RouteParams) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid product id' }, { status: 400 });
  try {
    const { user } = await requireAdminApi(await createClient(), request);
    const { data, error } = await createAdminClient().rpc('reset_sale_quantity_sold', { p_product_id: parsed.data, p_performed_by: user.id });
    if (error?.code === 'P0002') return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    if (error) {
      console.error('[sale-counter] Error:', error.message);
      return NextResponse.json({ error: 'Failed to reset the counter' }, { status: 500 });
    }
    return NextResponse.json({ previous: data, sale_quantity_sold: 0 });
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (error instanceof Error && error.message === 'Forbidden') return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
    console.error('[sale-counter] Error:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to reset the counter' }, { status: 500 });
  }
}
