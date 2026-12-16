/**
 * GET /api/admin/orders — unified orders list for the Payments page "Orders" tab:
 * paid orders, bank transfers, imported orders and access imported without an order, free claims, manual grants,
 * subscriptions and lead sign-ups.
 * Query: type (all|paid|transfer|import|free|manual|subscription|lead|other), status, search
 * (email / order no. / an imported order's number in the previous shop, with or without #), limit (1–100, default 50), cursor (from the previous page's nextCursor).
 * Admin only; reads with the service role after the admin check.
 * @see src/lib/orders/merge.ts
 * @see src/components/admin/OrdersTable.tsx
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminApi } from '@/lib/auth-server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkRateLimit } from '@/lib/rate-limiting';
import { parseOrderNumberQuery } from '@/lib/payments/search';
import { ACCESS_SOURCES_BY_TYPE, IMPORTED_ORDER_ACCESS_EXCLUSION, ORDER_TYPES, PAYMENT_GRANT_SOURCES, decodeOrdersCursor, isAfterCursor, mergeOrders, pageOrders, providersOfOrderType } from '@/lib/orders/merge';
import type { OrderProductInfo, OrdersCursor } from '@/lib/orders/merge';

const PAYMENT_STATUSES = ['completed', 'awaiting_payment', 'pending', 'refunded', 'partially_refunded', 'disputed', 'cancelled', 'abandoned'];

const querySchema = z.object({
  type: z.enum(['all', ...ORDER_TYPES]).default('all'),
  status: z.enum(['all', 'active', 'expired', 'confirmed', ...PAYMENT_STATUSES]).default('all'),
  search: z.string().trim().max(200).default(''),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(400).optional(),
});

/** Rows strictly older than the cursor (timestamp ≤ cursor, same-timestamp ties removed after merge). */
function olderThan<Q extends { lte: (column: string, value: string) => Q }>(query: Q, column: string, cursor: OrdersCursor | null): Q {
  return cursor ? query.lte(column, cursor.createdAt) : query;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  let userId: string;
  try {
    const auth = await requireAdminApi(await createClient(), request);
    userId = auth.user.id;
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return NextResponse.json({ error: message === 'Unauthorized' ? 'Unauthorized' : 'Forbidden' }, { status: message === 'Unauthorized' ? 401 : 403 });
  }
  if (!(await checkRateLimit('admin_orders_list', 120, 60, userId))) {
    return NextResponse.json({ error: 'Rate limited' }, { status: 429 });
  }

  const parsed = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid query' }, { status: 400 });
  const { type, status, search, limit } = parsed.data;
  const cursor = parsed.data.cursor ? decodeOrdersCursor(parsed.data.cursor) : null;
  if (parsed.data.cursor && !cursor) return NextResponse.json({ error: 'Invalid cursor' }, { status: 400 });

  const fetchSize = limit + 1;
  const orderNumber = parseOrderNumberQuery(search);
  const searchText = search && orderNumber === null ? search : null;
  const isPaymentStatus = PAYMENT_STATUSES.includes(status);
  const transactionProviders = type === 'all' ? null : providersOfOrderType(type);
  const wantsTransactions = (transactionProviders === null || transactionProviders.length > 0) && (status === 'all' || isPaymentStatus);
  const accessSources = type === 'all' ? Object.values(ACCESS_SOURCES_BY_TYPE).flat() : ACCESS_SOURCES_BY_TYPE[type] ?? [];
  const wantsAccesses = accessSources.length > 0 && orderNumber === null && ['all', 'active', 'expired'].includes(status);
  const wantsLeads = (type === 'all' || type === 'lead') && orderNumber === null && ['all', 'confirmed', 'pending'].includes(status);

  try {
    const db = createAdminClient();

    const loadTransactions = async () => {
      if (!wantsTransactions) return [];
      let query = (searchText ? db.rpc('search_payment_transactions', { p_search: searchText, p_include_identifiers: false }) : db.from('payment_transactions'))
        .select('id,order_number,customer_email,user_id,product_id,product_name,amount,currency,status,payment_provider,created_at,source_system,source_ref,source_gateway')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(fetchSize);
      if (transactionProviders) query = query.in('payment_provider', transactionProviders);
      if (isPaymentStatus) query = query.eq('status', status);
      // Digits are also the number an imported order had in the previous shop (source_ref, e.g. Woo #4512).
      if (orderNumber !== null) query = query.or(`order_number.eq.${orderNumber},source_ref.eq.${search.replace(/^#/, '')}`);
      const { data, error } = await olderThan(query, 'created_at', cursor);
      if (error) throw error;
      return data ?? [];
    };
    const loadAccesses = async () => {
      if (!wantsAccesses) return [];
      let query = (searchText ? db.rpc('search_order_accesses', { p_search: searchText }) : db.from('user_product_access'))
        .select('id,user_id,product_id,access_granted_at,access_expires_at,grant_source')
        .in('grant_source', accessSources)
        .not('grant_source', 'in', `(${PAYMENT_GRANT_SOURCES.join(',')})`)
        .or(IMPORTED_ORDER_ACCESS_EXCLUSION)
        .order('access_granted_at', { ascending: false }).order('id', { ascending: false }).limit(fetchSize);
      const nowIso = new Date().toISOString();
      if (status === 'active') query = query.or(`access_expires_at.is.null,access_expires_at.gt.${nowIso}`);
      if (status === 'expired') query = query.lte('access_expires_at', nowIso);
      const { data, error } = await olderThan(query, 'access_granted_at', cursor);
      if (error) throw error;
      return data ?? [];
    };
    const loadLeads = async () => {
      if (!wantsLeads) return [];
      let query = (searchText ? db.rpc('search_order_leads', { p_search: searchText }) : db.from('lead_submissions')).select('id,email,product_id,confirmed_at,created_at')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(fetchSize);
      if (status === 'confirmed') query = query.not('confirmed_at', 'is', null);
      if (status === 'pending') query = query.is('confirmed_at', null);
      const { data, error } = await olderThan(query, 'created_at', cursor);
      if (error) throw error;
      return data ?? [];
    };

    const [transactions, accesses, leads] = await Promise.all([loadTransactions(), loadAccesses(), loadLeads()]);

    const productIds = [...new Set([...transactions, ...accesses, ...leads].map(r => r.product_id).filter((id): id is string => Boolean(id)))];
    const userIds = [...new Set([...accesses.map(a => a.user_id), ...transactions.filter(t => !t.customer_email && t.user_id).map(t => t.user_id as string)])];
    const [productsRes, emailsRes] = await Promise.all([
      productIds.length ? db.from('products').select('id,name,slug').in('id', productIds) : Promise.resolve({ data: [], error: null }),
      userIds.length ? db.from('user_access_stats').select('user_id,email').in('user_id', userIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (productsRes.error) throw productsRes.error;
    if (emailsRes.error) throw emailsRes.error;

    const products = new Map<string, OrderProductInfo>((productsRes.data ?? []).map(p => [p.id, { name: p.name, slug: p.slug }]));
    const emails = new Map<string, string>();
    for (const row of emailsRes.data ?? []) if (row.user_id && row.email) emails.set(row.user_id, row.email);

    const merged = mergeOrders({ transactions, accesses, leads, products, emails }).filter(row => isAfterCursor(row, cursor));
    const { page, nextCursor } = pageOrders(merged, limit);
    return NextResponse.json({ orders: page, nextCursor }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[GET /api/admin/orders] Error:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to load orders' }, { status: 500 });
  }
}
