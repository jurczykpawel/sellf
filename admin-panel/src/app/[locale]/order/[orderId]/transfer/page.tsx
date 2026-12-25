/** Public order instructions, scoped by the signed link. @see lib/orders/transfer-token.ts */
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { z } from 'zod';
import TransferStatusRefresh from '@/components/checkout/TransferStatusRefresh';
import TransferDeclaration from '@/components/checkout/TransferDeclaration';
import TransferInstructions from '@/components/checkout/TransferInstructions';
import QuickPayButton from '@/components/checkout/QuickPayButton';
import { quoteOrderPayment } from '@/lib/orders/quick-pay';
import { formatTransferDeadline, isReservationOverdue, transferDeadline } from '@/lib/orders/transfer-format';
import { verifyTransferToken } from '@/lib/orders/transfer-token';
import { checkRateLimitForIdentifier } from '@/lib/rate-limiting';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Metadata } from 'next';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function TransferPage({ params, searchParams }: { params: Promise<{ orderId: string; locale: string }>; searchParams: Promise<{ token?: string }> }) {
  const { orderId, locale } = await params, { token } = await searchParams;
  if (!z.uuid().safeParse(orderId).success || !verifyTransferToken(token, orderId) || !await checkRateLimitForIdentifier('transfer_instructions', 60, 1, `order:${orderId}`)) notFound();
  const { data: tx } = await createAdminClient().from('payment_transactions').select('id,payment_provider,product_id,coupon_id,customer_email,amount,currency,order_number,payment_due_at,transfer_details,status,release_at,invoice_hold_at,transfer_declared_at,metadata,sales_mode,products(slug,is_active,sales_mode)').eq('id', orderId).eq('payment_provider', 'bank_transfer').single();
  if (!tx) notFound();
  const t = await getTranslations({ locale, namespace: 'bankTransfer' });
  const unpaid = tx.status === 'awaiting_payment', cancelled = tx.status === 'cancelled';
  const now = new Date(), quote = quoteOrderPayment(tx, now);
  // Past the deadline the release job cancels the order soon: say so instead of "reserved until <past date>".
  const overdue = isReservationOverdue(tx, now);
  const product = (Array.isArray(tx.products) ? tx.products[0] : tx.products) as { slug: string; is_active: boolean; sales_mode?: string } | null;
  // A product moved to Managed Payments takes no online payment for a waiting transfer (quick-pay refuses it).
  const managed = tx.sales_mode === 'managed' || product?.sales_mode === 'managed';
  return <main className="max-w-2xl mx-auto p-6 my-10"><TransferStatusRefresh status={tx.status} releaseAt={tx.release_at} /><h1 className="text-2xl font-semibold">{t(cancelled ? 'cancelledTitle' : 'thanks', { number: tx.order_number ?? '' })}</h1>
    {!cancelled && !overdue && <p className="mt-3">{t(`status_${tx.status}`)}</p>}
    {unpaid && tx.invoice_hold_at && !tx.release_at && <p className="mt-3">{t('invoiceHold')}</p>}
    {unpaid && (tx.metadata as { access_on_placement?: boolean } | null)?.access_on_placement !== true && <p className="mt-3">{t('accessAfterPayment')}</p>}
    {unpaid && !overdue && tx.release_at && <p className="mt-3 font-semibold">{t('reservedUntil', { date: formatTransferDeadline(tx.release_at, locale) })}</p>}
    <TransferInstructions paid={tx.status === 'completed'} cancelled={cancelled} overdue={overdue} transfer={tx.transfer_details} amount={tx.amount} currency={tx.currency} dueAt={transferDeadline(tx)} print />
    {quote.mode === 'settle' && !managed && <QuickPayButton orderId={orderId} token={token!} amount={quote.amount} currency={quote.currency} />}
    {/* A cancelled order cannot be paid; the buyer who still wants it places a new order from the product page. */}
    {cancelled && product?.is_active && <p className="my-4 print:hidden">{t('cancelledNewOrder')} <a className="underline" href={`/${locale}/p/${product.slug}`}>{t('cancelledProductLink')}</a></p>}
    {unpaid && <TransferDeclaration orderId={orderId} token={token!} declaredAt={tx.transfer_declared_at} overdue={overdue} />}
  </main>;
}
