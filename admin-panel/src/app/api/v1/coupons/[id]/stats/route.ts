/**
 * Coupons API v1 - Coupon Statistics
 *
 * GET /api/v1/coupons/:id/stats - Get usage statistics for a coupon
 */

import { NextRequest } from 'next/server';
import {
  handleCorsPreFlight,
  jsonResponse,
  apiError,
  authenticate,
  handleApiError,
  successResponse,
  API_SCOPES,
} from '@/lib/api';
import { canReadBuyers } from '@/lib/api/api-keys';
import { validateUUID } from '@/lib/validations/product';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Sums kept apart per currency; one number only when every amount shares a currency. */
class CurrencyTotals {
  private readonly totals = new Map<string | null, number>();
  add(currency: string | null, amount: number | null | undefined): void {
    this.totals.set(currency, (this.totals.get(currency) ?? 0) + Number(amount ?? 0));
  }
  /** The single-currency total under `amountKey` (null when currencies differ) and every total under `listKey`. */
  fields<A extends string, L extends string>(amountKey: A, listKey: L): Record<A, number | null> & Record<L, { currency: string | null; amount: number }[]> {
    const byCurrency = Array.from(this.totals, ([currency, amount]) => ({ currency, amount }));
    const single = byCurrency.length <= 1 ? (byCurrency[0]?.amount ?? 0) : null;
    return { [amountKey]: single, [listKey]: byCurrency } as Record<A, number | null> & Record<L, { currency: string | null; amount: number }[]>;
  }
}

export async function OPTIONS(request: NextRequest) {
  return handleCorsPreFlight(request);
}

/**
 * GET /api/v1/coupons/:id/stats
 *
 * Get usage statistics for a specific coupon.
 *
 * Returns:
 * - total_redemptions: number
 * - total_discount_by_currency: [{ currency, amount }] (discounts summed per order currency)
 * - total_discount_amount: number | null (the same sum when every order used one currency, else null)
 * - unique_users: number (distinct emails)
 * - recent_redemptions: array of last 10 uses
 * - daily_usage: array of usage by day (last 30 days)
 * - usage_by_product: array of usage breakdown by product
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const auth = await authenticate(request, [API_SCOPES.COUPONS_READ]);
    const { id } = await params;

    // Validate ID format
    const idValidation = validateUUID(id);
    if (!idValidation.isValid) {
      return apiError(request, 'INVALID_INPUT', 'Invalid coupon ID format');
    }

    // Check coupon exists and get basic info
    const { data: coupon, error: couponError } = await auth.supabase
      .from('coupons')
      .select('id, code, current_usage_count, usage_limit_global, usage_limit_per_user, currency')
      .eq('id', id)
      .single();

    if (couponError || !coupon) {
      return apiError(request, 'NOT_FOUND', 'Coupon not found');
    }

    // Get redemptions with stats
    const { data: redemptions, error: redemptionsError } = await auth.supabase
      .from('coupon_redemptions')
      .select('id, customer_email, discount_amount, redeemed_at, transaction_id')
      .eq('coupon_id', id)
      .order('redeemed_at', { ascending: false });

    if (redemptionsError) {
      console.error('Error fetching redemptions:', redemptionsError);
      return apiError(request, 'INTERNAL_ERROR', 'Failed to fetch coupon statistics');
    }

    const allRedemptions = redemptions || [];

    // A coupon without a fixed currency is used in orders of different currencies: amounts are only
    // added up within one currency, the order's (or the coupon's when there is no order).
    const transactionIds = allRedemptions
      .filter((r): r is typeof r & { transaction_id: string } => r.transaction_id !== null)
      .map(r => r.transaction_id);
    const { data: transactions } = transactionIds.length > 0
      ? await auth.supabase.from('payment_transactions').select('id, product_id, currency, products!inner(name)').in('id', transactionIds)
      : { data: [] };
    const transactionById = new Map((transactions ?? []).map(t => [t.id, t]));
    const currencyOf = (r: { transaction_id: string | null }): string | null =>
      (r.transaction_id && transactionById.get(r.transaction_id)?.currency) || coupon.currency || null;

    // Calculate statistics
    const totalRedemptions = allRedemptions.length;
    const totalDiscount = new CurrencyTotals();
    for (const r of allRedemptions) totalDiscount.add(currencyOf(r), r.discount_amount);
    const uniqueEmails = new Set(allRedemptions.map(r => r.customer_email.toLowerCase()));
    const uniqueUsers = uniqueEmails.size;

    // Recent redemptions (last 10)
    const buyers = canReadBuyers(auth.scopes);
    const recentRedemptions = allRedemptions.slice(0, 10).map(r => ({
      id: r.id,
      customer_email: buyers ? r.customer_email : null,
      discount_amount: r.discount_amount,
      currency: currencyOf(r),
      redeemed_at: r.redeemed_at,
      transaction_id: buyers ? r.transaction_id : null,
    }));

    // Daily usage (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const dailyUsageMap = new Map<string, { count: number; amount: CurrencyTotals }>();

    // Initialize last 30 days with zeros
    for (let i = 0; i < 30; i++) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const dateStr = date.toISOString().split('T')[0];
      dailyUsageMap.set(dateStr, { count: 0, amount: new CurrencyTotals() });
    }

    // Fill in actual data
    for (const r of allRedemptions) {
      const dateStr = r.redeemed_at.split('T')[0];
      const existing = dailyUsageMap.get(dateStr);
      if (existing) {
        existing.count++;
        existing.amount.add(currencyOf(r), r.discount_amount);
      }
    }

    const dailyUsage = Array.from(dailyUsageMap.entries())
      .map(([date, data]) => ({ date, count: data.count, ...data.amount.fields('amount', 'amount_by_currency') }))
      .sort((a, b) => a.date.localeCompare(b.date));

    // Product breakdown via transactions
    const productUsageMap = new Map<string, { name: string; count: number; amount: CurrencyTotals }>();
    for (const t of transactions ?? []) {
      const redemption = allRedemptions.find(r => r.transaction_id === t.id);
      const products = t.products as unknown as { name: string } | { name: string }[];
      const productName = (Array.isArray(products) ? products[0]?.name : products?.name) || 'Unknown';
      const existing = productUsageMap.get(t.product_id) || { name: productName, count: 0, amount: new CurrencyTotals() };
      existing.count++;
      existing.amount.add(t.currency, redemption?.discount_amount);
      productUsageMap.set(t.product_id, existing);
    }
    const usageByProduct = Array.from(productUsageMap.entries())
      .map(([product_id, data]) => ({ product_id, product_name: data.name, count: data.count, ...data.amount.fields('amount', 'amount_by_currency') }))
      .sort((a, b) => b.count - a.count);

    // Calculate remaining uses
    const remainingGlobalUses = coupon.usage_limit_global
      ? Math.max(0, coupon.usage_limit_global - totalRedemptions)
      : null;

    return jsonResponse(
      successResponse({
        coupon_id: id,
        coupon_code: coupon.code,
        currency: coupon.currency,
        summary: {
          total_redemptions: totalRedemptions,
          ...totalDiscount.fields('total_discount_amount', 'total_discount_by_currency'),
          unique_users: uniqueUsers,
          usage_limit_global: coupon.usage_limit_global,
          usage_limit_per_user: coupon.usage_limit_per_user,
          remaining_global_uses: remainingGlobalUses,
        },
        recent_redemptions: recentRedemptions,
        daily_usage: dailyUsage,
        usage_by_product: usageByProduct,
      }),
      request
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
