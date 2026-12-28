// app/api/admin/payments/export/route.ts
// API endpoint for exporting payment data as CSV

import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from "@/lib/supabase/admin";

import { requireAdminApiWithRequest } from '@/lib/auth-server';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limiting';
import { resolveCurrentTier } from '@/lib/license/resolve';
import { hasFeature } from '@/lib/license/features';
import { buildCsv } from '@/lib/csv/sanitize';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';

export async function POST(request: NextRequest) {
  try {
    const { user } = await requireAdminApiWithRequest(request);

    // CSV export requires at least Registered Free license
    const tier = await resolveCurrentTier();
    if (!hasFeature(tier, 'csv-export')) {
      return NextResponse.json(
        { error: 'CSV export requires a Sellf license. Register at sellf.app to get a free key.', code: 'license_required' },
        { status: 403 }
      );
    }

    // Use admin client for public data (FK embedding requires correct schema)
    const supabase = createAdminClient();

    // SECURITY: Rate limit export operations (heavy DB queries)
    const rateLimitOk = await checkRateLimit(
      RATE_LIMITS.ADMIN_EXPORT.actionType,
      RATE_LIMITS.ADMIN_EXPORT.maxRequests,
      RATE_LIMITS.ADMIN_EXPORT.windowMinutes,
      user.id
    );

    if (!rateLimitOk) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 5 exports per hour.', code: 'rate_limited' },
        { status: 429 }
      );
    }

    // Get filters from request body
    const filters = await readJsonBody<{ status?: string; dateRange?: string }>(request);

    // Build query for transactions
    let query = supabase
      .from('payment_transactions')
      .select(`
        id,
        session_id,
        user_id,
        amount,
        currency,
        status,
        refunded_amount,
        refund_reason,
        created_at,
        updated_at,
        product_name,
        products(name, slug)
      `)
      .order('created_at', { ascending: false });

    // Apply status filter
    if (filters.status && filters.status !== 'all') {
      query = query.eq('status', filters.status);
    }

    // Apply date range filter
    if (filters.dateRange && filters.dateRange !== 'all') {
      const days = parseInt(filters.dateRange);
      if (!isNaN(days) && days > 0) {
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - days);
        query = query.gte('created_at', startDate.toISOString());
      }
    }

    const { data: transactions, error } = await query;

    if (error) {
      console.error('Error fetching transactions for export:', error);
      return NextResponse.json({ error: 'Failed to fetch transactions' }, { status: 500 });
    }

    // Convert to CSV
    const csvHeaders = [
      'Transaction ID',
      'Session ID',
      'User ID',
      'Product Name',
      'Product Slug',
      'Amount',
      'Currency',
      'Status',
      'Refunded Amount',
      'Refund Reason',
      'Created At',
      'Updated At'
    ];

    const csvRows = transactions?.map((transaction: Record<string, unknown>) => {
      const products = transaction.products as Record<string, unknown> | Record<string, unknown>[] | null;
      const product = Array.isArray(products) ? products[0] : products;
      return [
        transaction.id,
        transaction.session_id,
        transaction.user_id,
        (product as Record<string, unknown> | null)?.name || transaction.product_name || '',
        (product as Record<string, unknown> | null)?.slug || '',
        transaction.amount,
        transaction.currency,
        transaction.status,
        transaction.refunded_amount || 0,
        transaction.refund_reason || '',
        new Date(String(transaction.created_at)).toISOString(),
        new Date(String(transaction.updated_at)).toISOString(),
      ];
    }) || [];

    const csvContent = buildCsv(csvHeaders, csvRows);

    // Return CSV file
    return new Response(csvContent, {
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="payments-${new Date().toISOString().split('T')[0]}.csv"`,
      },
    });

  } catch (error) {
    if (error instanceof ApiPayloadTooLargeError) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (error instanceof Error && error.message === 'Forbidden') {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
    }
    console.error('Export API error:', error);
    return NextResponse.json({ error: 'Failed to export data' }, { status: 500 });
  }
}
