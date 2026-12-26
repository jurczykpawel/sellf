/** Online payment of an unpaid transfer order from the signed order link. @see lib/orders/quick-pay.ts */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { getSellfBaseUrl } from '@/lib/embed/checkout-embed';
import { paymentModeProblem } from '@/lib/orders/payment-mode';
import { createQuickPaySession, QuickPayInProgressError, quoteOrderPayment } from '@/lib/orders/quick-pay';
import { orderPageUrl, verifyTransferToken } from '@/lib/orders/transfer-token';
import { checkRateLimit } from '@/lib/rate-limiting';
import { getStripeServer } from '@/lib/stripe/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { NextRequest } from 'next/server';

const inputSchema = z.object({ token: z.string().max(80), expectedAmount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).strict();

export async function POST(request: NextRequest, { params }: { params: Promise<{ orderId: string }> }): Promise<NextResponse> {
  const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  try {
    if (!await checkRateLimit('order_quick_pay', 10, 10)) return reply({ error: 'Too many requests' }, 429);
    const { orderId } = await params;
    const parsed = inputSchema.safeParse(await readJsonBody(request));
    if (!z.uuid().safeParse(orderId).success || !parsed.success) return reply({ error: 'Invalid request' }, 400);
    if (!verifyTransferToken(parsed.data.token, orderId)) return reply({ error: 'Not found' }, 404);
    const db = createAdminClient();
    const { data: tx } = await db.from('payment_transactions').select('id,sales_mode,payment_provider,status,amount,currency,product_id,coupon_id,order_number,customer_email,release_at,metadata,products(name,sales_mode)')
      .eq('id', orderId).eq('payment_provider', 'bank_transfer').single();
    if (!tx) return reply({ error: 'Not found' }, 404);
    const now = new Date(), base = getSellfBaseUrl();
    const locale = (tx.metadata as Record<string, unknown> | null)?.locale === 'pl' ? 'pl' : 'en';
    const product = (Array.isArray(tx.products) ? tx.products[0] : tx.products) as { name: string; sales_mode?: string } | null;
    const problem = await paymentModeProblem(db, product ?? tx, { entry: 'quick_pay', locale, orderMode: tx.sales_mode });
    if (problem) return reply({ code: problem.code, error: problem.error }, problem.status);
    const quote = quoteOrderPayment(tx, now);
    if (quote.mode === 'paid') return reply({ reason: 'paid' }, 409);
    // Refused on the server whatever the page shows: a cancelled order is never payable by the buyer.
    if (quote.mode === 'unavailable') return reply({ reason: quote.reason }, 409);
    if (quote.amount !== parsed.data.expectedAmount) return reply({ reason: 'amount_changed', quote }, 409);
    const session = await createQuickPaySession(db, await getStripeServer(), tx, quote,
      { baseUrl: base, returnUrl: orderPageUrl(orderId, locale, base, parsed.data.token), now, productName: product?.name ?? 'Order' });
    return reply(session);
  } catch (error) {
    if (error instanceof QuickPayInProgressError) return reply({ reason: 'payment_in_progress' }, 409);
    if (!(error instanceof ApiPayloadTooLargeError)) console.error('[quick-pay] Session unavailable:', error instanceof Error ? error.message : 'Unknown error');
    return reply({ error: error instanceof ApiPayloadTooLargeError ? 'Request too large' : 'Payment unavailable' }, error instanceof ApiPayloadTooLargeError ? 413 : 500);
  }
}
