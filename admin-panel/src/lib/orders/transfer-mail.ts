/** Buyer mails for a transfer order over the Auth mail channel. @see auth/magic-link/request.ts, supabase/templates/magic-link.html */
import { resolveCustomerLocale } from '@/lib/webhooks/customer-locale';
import { sendTrustedMagicLink } from '@/lib/auth/magic-link/request';
import { licenseMailContext } from '@/lib/auth/magic-link/license-link';
import { buildPostCheckoutMagicLinkRedirect } from '@/lib/auth/magic-link-redirect';
import { getSellfBaseUrl } from '@/lib/embed/checkout-embed';
import { formatPrice } from '@/lib/constants';
import { fromMinorUnits } from '@/lib/currency/minor-units';
import { formatTransferAccount, formatTransferDeadline, transferDeadline } from '@/lib/orders/transfer-format';
import { buildOrderPayLink } from '@/lib/orders/transfer-token';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

import { claimConsentMail, consentMailData } from '@/lib/orders/delivery-consent-mail';
import type { DeliveryConsentRecord } from '@/lib/orders/delivery-consent-server';
import { ORDER_NOTICES, NOTICE_RETRY_DELAY, PAID_NOTICE_MAX_ATTEMPTS, noticeMatchesStatus, paidNoticeDue, paidNoticeRetryDelay, type OrderNotice } from '@/lib/orders/notice-state';
export type { OrderNotice } from '@/lib/orders/notice-state';
export type OrderNoticeResult = { sent: boolean; outcome: 'sent' | 'skipped' | 'refused' | 'unknown' | 'error' };

/** Reserves one notice per order; confirmed refusals remain eligible for recovery. */
export async function sendOrderNotice(db: SupabaseClient<Database>, id: string, notice: OrderNotice, retryUnknown = false): Promise<OrderNoticeResult> {
  const spec = ORDER_NOTICES[notice];
  try {
    const { data: tx } = await db.from('payment_transactions').select('*').eq('id', id).single();
    if (!tx || tx.payment_provider !== 'bank_transfer' || !noticeMatchesStatus(notice, tx.status) || !tx.customer_email || !tx.product_id) return { sent: false, outcome: 'skipped' };
    const previous = tx[spec.column];
    if (previous && (!retryUnknown || !tx[spec.state] || Date.parse(previous) > Date.now() - NOTICE_RETRY_DELAY)) return { sent: false, outcome: 'skipped' };
    if (retryUnknown && !previous) return { sent: false, outcome: 'skipped' };
    if (notice === 'reminder' && !tx.release_at) return { sent: false, outcome: 'skipped' };
    if (notice === 'paid' && (tx.fulfillment_pending || (tx.transfer_paid_mail_retry_at && Date.parse(tx.transfer_paid_mail_retry_at) > Date.now()))) {
      return { sent: false, outcome: 'skipped' };
    }
    // The administrator's own retry does not wait.
    if (notice !== 'paid' && !retryUnknown && tx.notice_mail_retry_at && Date.parse(tx.notice_mail_retry_at) > Date.now()) return { sent: false, outcome: 'skipped' };
    const meta = tx.metadata as Record<string, unknown> | null;
    const { data: product } = await db.from('products').select('slug,name').eq('id', tx.product_id).single();
    if (!product) return { sent: false, outcome: 'skipped' };
    const transfer = (tx.transfer_details ?? {}) as Record<string, string>, locale = await resolveCustomerLocale(db, meta?.locale);
    const pl = locale === 'pl', base = getSellfBaseUrl();
    const amount = formatPrice(fromMinorUnits(tx.amount, tx.currency), tx.currency, locale);
    const due = formatTransferDeadline(transferDeadline(tx), locale);
    const transferDetails = notice === 'cancelled' || notice === 'paid' ? undefined : Object.fromEntries(Object.entries({
      holder: transfer.holder, account: formatTransferAccount(transfer.account), bank: transfer.bank, title: transfer.title, amount, due,
    }).filter(([, value]) => value));
    const releaseText = notice === 'reminder'
      ? (pl ? `Nie widzimy jeszcze wpłaty. Jeśli chcesz zachować miejsce i cenę, zapłać online na stronie zamówienia albo zrób przelew i kliknij tam „Wysłałem przelew” do ${due}. Po tym terminie miejsce i cena przepadają.`
        : `We have not received your payment yet. To keep your seat and price, pay online on the order page, or send the transfer and click "I have sent the transfer" there, by ${due}. After that the seat and price are released.`)
      : notice === 'cancelled'
        ? `${tx.cancel_reason === 'payment_window_expired'
          ? (pl ? 'Zamówienie zostało anulowane, bo nie otrzymaliśmy wpłaty w terminie.' : 'The order was cancelled because we did not receive the payment in time.')
          : (pl ? 'Zamówienie zostało anulowane.' : 'The order was cancelled.')} ${pl
          ? 'Nie wysyłaj już przelewu; jeśli płatność jest w drodze, skontaktuj się ze sprzedawcą.'
          : 'Please do not send the transfer; if it is already on its way, contact the seller.'}`
        : undefined;
    const data: Record<string, string | Record<string, string>> = notice === 'paid' ? { locale, purchase_product: product.name, purchase_amount: amount, payment_received: 'true' }
      : { locale, mail_kind: spec.kind!, ...(notice === 'placed' ? { access_on_placement: meta?.access_on_placement === true ? 'true' : 'false' } : {}), purchase_product: product.name, purchase_amount: amount,
        pay_url: buildOrderPayLink(tx.id, locale, base).url, ...(transferDetails ? { transfer: transferDetails } : {}), ...(releaseText ? { release_text: releaseText } : {}), ...(notice === 'cancelled' && tx.cancel_note ? { cancel_reason_text: tx.cancel_note } : {}) };
    if (notice === 'paid') {
      const orderIds = [tx.id, tx.session_id, tx.stripe_payment_intent_id, tx.stripe_invoice_id].filter((value): value is string => Boolean(value));
      Object.assign(data, await licenseMailContext(db, tx.customer_email, orderIds));
    }
    const claimedAt = new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString();
    let query = db.from('payment_transactions').update({
      [spec.column]: claimedAt, [spec.state]: true, ...(notice === 'paid' ? { transfer_paid_mail_retry_at: null } : {}),
    } as Database['public']['Tables']['payment_transactions']['Update']).eq('id', id).in('status', [...spec.statuses]);
    if (notice === 'paid') query = query.eq('fulfillment_pending', false).or(paidNoticeDue(claimedAt));
    query = previous ? query.eq(spec.column, previous).eq(spec.state, true) : query.is(spec.column, null);
    const claim = await query.select('id,transfer_paid_mail_attempts,notice_mail_attempts').maybeSingle();
    if (claim.error || !claim.data) return { sent: false, outcome: 'skipped' };
    // The order's confirmation of the consent goes with the first mail, also with buyer mails off.
    const record = tx.delivery_consent as DeliveryConsentRecord | null;
    const consent = notice === 'placed' && record?.required && await claimConsentMail(db, tx.id) ? consentMailData(record) : null;
    if (consent) data.delivery_consent = consent.data as never;
    const result = await sendTrustedMagicLink({ orderMail: true, transactionalOnly: !consent && (!!tx.user_id || (notice !== 'paid' && !(notice === 'placed' && meta?.access_on_placement === true))), email: tx.customer_email,
      ...(notice === 'paid' && !tx.user_id ? { paidTransferAccess: true } : {}),
      redirectTo: buildPostCheckoutMagicLinkRedirect({ origin: base, productSlug: product.slug, locale, sessionId: undefined, paymentIntentId: undefined }), data });
    if (consent && !result.ok && !result.deliveryUnknown) await db.from('payment_transactions').update({ delivery_consent_mailed_at: null }).eq('id', tx.id);
    if (!result.ok && !result.deliveryUnknown && notice === 'paid') {
      // Every confirmed refusal waits longer; the last one keeps the reservation flagged for the administrator.
      const attempts = claim.data.transfer_paid_mail_attempts + 1;
      const handOver = attempts >= PAID_NOTICE_MAX_ATTEMPTS;
      if (handOver) console.error('[transfer-mail] Payment confirmation refused repeatedly; held for the administrator:', id);
      await db.from('payment_transactions').update(handOver ? { transfer_paid_mail_attempts: attempts } : {
        transfer_paid_mail_sent_at: null, transfer_paid_mail_delivery_unknown: false, transfer_paid_mail_attempts: attempts,
        transfer_paid_mail_retry_at: new Date(Date.now() + paidNoticeRetryDelay(attempts)).toISOString(),
      }).eq('id', id).eq(spec.column, claimedAt);
    } else if (!result.ok && !result.deliveryUnknown) {
      // The first retry is the next run; later ones wait longer, and the last refusal keeps the claim.
      const attempts = claim.data.notice_mail_attempts + 1;
      const handOver = attempts >= PAID_NOTICE_MAX_ATTEMPTS;
      if (handOver) console.error('[transfer-mail] Order notice refused repeatedly; held for the administrator:', id);
      await db.from('payment_transactions').update((handOver ? { notice_mail_attempts: attempts } : {
        [spec.column]: null, [spec.state]: false, notice_mail_attempts: attempts,
        notice_mail_retry_at: attempts > 1 ? new Date(Date.now() + paidNoticeRetryDelay(attempts - 1)).toISOString() : null,
      }) as Database['public']['Tables']['payment_transactions']['Update']).eq('id', id).eq(spec.column, claimedAt);
    } else if (result.ok) {
      await db.from('payment_transactions').update({ [spec.state]: false, ...(notice === 'paid' ? { transfer_paid_mail_attempts: 0 } : { notice_mail_attempts: 0, notice_mail_retry_at: null }) } as Database['public']['Tables']['payment_transactions']['Update']).eq('id', id).eq(spec.column, claimedAt);
    } else if (!result.ok) {
      console.error('[transfer-mail] Delivery outcome unknown; automatic retry held:', id);
    }
    return { sent: result.ok && !result.skipped, outcome: result.ok ? result.skipped ? 'skipped' : 'sent' : result.deliveryUnknown ? 'unknown' : 'refused' };
  } catch { console.error('[transfer-mail] Delivery unavailable; check saved notice state:', id); return { sent: false, outcome: 'error' }; }
}
