'use client';

/** Paid Stripe payments waiting for the admin: deleted product (refund in Stripe or manual access) or an order saved at the charged amount but not as priced (keep or refund the order). @see lib/stripe/payment-reconciliation.ts */
import { useEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { getPaymentsNeedingReconciliation, resolvePaymentReconciliation } from '@/lib/actions/payments-reconciliation';
import { fromMinorUnits } from '@/lib/currency/minor-units';
import type { PaymentReconciliationReason, PaymentToReconcile, RecordedDispute } from '@/lib/stripe/payment-reconciliation';

const REASON_LABELS = {
  product_deleted: 'reasons.productDeleted', coupon_not_redeemed: 'reasons.couponNotRedeemed',
  price_changed: 'reasons.priceChanged', bump_unavailable: 'reasons.bumpUnavailable',
  currency_changed: 'reasons.currencyChanged', below_minimum: 'reasons.belowMinimum', order_mismatch: 'reasons.orderMismatch',
} as const satisfies Record<PaymentReconciliationReason, string>;
/** Stripe dispute statuses with a label; any other status is shown as Stripe names it. */
const DISPUTE_STATUSES: ReadonlySet<string> = new Set(['warning_needs_response', 'warning_under_review', 'warning_closed',
  'needs_response', 'under_review', 'won', 'lost', 'prevented', 'appeal_needs_response', 'appeal_under_review']);

export default function PaymentsReconciliationPanel() {
  const t = useTranslations('admin.payments.reconciliation');
  const format = useFormatter();
  const [payments, setPayments] = useState<PaymentToReconcile[]>([]);
  const [resolving, setResolving] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState(false);
  const [resolvedAll, setResolvedAll] = useState(false);
  /** Row to focus after a decision removed the focused one: the next payment, or the list heading. */
  const focusAfterResolve = useRef<string | null>(null);
  const rowHeaders = useRef(new Map<string, HTMLTableCellElement>());
  const summaryRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusAfterResolve.current === null) return;
    (rowHeaders.current.get(focusAfterResolve.current) ?? summaryRef.current)?.focus();
    focusAfterResolve.current = null;
  }, [payments]);
  useEffect(() => {
    let cancelled = false;
    getPaymentsNeedingReconciliation().then(result => { if (!cancelled && result.success && result.data) setPayments(result.data); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (payments.length === 0 && !resolvedAll) return null;
  const markResolved = async (id: string) => {
    setResolving(id); setResolveError(false);
    const result = await resolvePaymentReconciliation(id).catch(() => ({ success: false }));
    if (result.success) {
      const index = payments.findIndex(p => p.id === id);
      const rest = payments.filter(p => p.id !== id);
      focusAfterResolve.current = rest[Math.min(index, rest.length - 1)]?.id ?? '';
      setResolvedAll(rest.length === 0);
      setPayments(rest);
    } else setResolveError(true);
    setResolving(null);
  };
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Warsaw' });
  const money = (p: { amount: number; currency: string }) => format.number(fromMinorUnits(p.amount, p.currency), { style: 'currency', currency: p.currency.toUpperCase() });
  const disputeStatus = (d: RecordedDispute) => DISPUTE_STATUSES.has(d.status) ? t(`disputeStatuses.${d.status}`) : d.status;
  return (
    <details className="border-2 border-sf-border-subtle bg-sf-base" data-testid="payments-reconciliation" open>
      <summary ref={summaryRef} className="cursor-pointer p-4 font-semibold text-sf-heading">{payments.length === 0 ? t('allResolved') : t('title', { count: payments.length })}</summary>
      {payments.length > 0 && <div className="overflow-x-auto p-4 pt-0">
        <p className="mb-3 text-sm text-sf-muted">{t('help')}</p>
        {resolveError && <p role="alert" className="mb-3 text-sm text-sf-danger">{t('resolveFailed')}</p>}
        <table className="w-full text-sm text-sf-heading">
          <caption className="sr-only">{t('title', { count: payments.length })}</caption>
          <thead><tr className="border-b-2 border-sf-border-medium">
            {(['payment', 'email', 'amount', 'product', 'reason', 'recorded', 'decision'] as const).map(key => <th key={key} scope="col" className="text-left p-2">{t(key)}</th>)}
          </tr></thead>
          <tbody>{payments.map(p => <tr key={p.id} className="border-b border-sf-border-subtle">
            <th scope="row" tabIndex={-1} ref={cell => { if (cell) rowHeaders.current.set(p.id, cell); else rowHeaders.current.delete(p.id); }}
              className="text-left p-2 font-mono text-xs break-all">{p.paymentId}</th>
            <td className="p-2">{p.customerEmail}</td><td className="p-2 tabular-nums">{money(p)}{p.refundedAmount > 0 &&
              <span className="block text-sf-muted" data-testid="reconciliation-refunded">{t('refunded', { amount: money({ amount: p.refundedAmount, currency: p.currency }) })}</span>}</td>
            <td className="p-2">{p.productName ?? <span className="text-sf-muted">{t('productDeleted')}</span>}</td>
            <td className="p-2">{t(REASON_LABELS[p.reason] ?? REASON_LABELS.product_deleted)}{p.orderNumber !== null && <>
              {' '}{/* Full load: the payments dashboard reads `?order=` when it mounts. */}<a className="underline" href={`?order=${p.orderNumber}`}>{t('openOrder', { number: p.orderNumber })}</a></>}
              {p.disputes.length > 0 && <ul className="mt-1 text-sf-danger">{p.disputes.map(d => <li key={d.id} data-testid="reconciliation-dispute">
                {t('dispute', { status: disputeStatus(d), amount: money(d), reason: d.reason, date: date(d.created) })}</li>)}</ul>}</td>
            <td className="p-2">{date(p.recordedAt)}</td>
            <td className="p-2">{p.disputeOpen ? <span className="text-sf-muted">{t('disputeOpen')}</span>
              : <button type="button" className="underline disabled:opacity-50" disabled={resolving !== null}
                aria-label={p.orderNumber !== null ? t('markResolvedOrder', { number: p.orderNumber }) : t('markResolvedPayment', { payment: p.paymentId })}
                onClick={() => markResolved(p.id)}>{t('markResolved')}</button>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </details>
  );
}
