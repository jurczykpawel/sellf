'use client';
/** Recorded disputes for the selected order. @see getPaymentDetailSections */
import { useLocale, useTranslations } from 'next-intl';
import { fromMinorUnits } from '@/lib/currency/minor-units';
import { disputeStatusLabel } from '@/lib/payments/dispute-status';
import type { ActionResponse } from '@/lib/actions/admin-auth';
import type { PaymentDisputeDetail } from '@/lib/actions/payment-details';

export default function PaymentDisputeSection({ result }: { result: ActionResponse<PaymentDisputeDetail[]> | null }) {
  const t = useTranslations('admin.payments.reconciliation');
  const locale = useLocale();
  if (!result || (result.success && !result.data?.length)) return null;
  return <section aria-label={t('disputeTitle')} className="my-4 rounded-xl border border-sf-border bg-sf-base p-4 space-y-3">
    <h4 className="font-semibold text-sf-heading">{t('disputeTitle')}</h4>
    {!result.success ? <p role="status">{t('disputeError')}</p> : <ul className="space-y-1 text-sm">
      {result.data?.map(({ status, amount, currency }, index) => <li key={index} className="flex justify-between gap-4">
        <span>{disputeStatusLabel(status, t)}</span>
        {amount != null && currency && <span>{new Intl.NumberFormat(locale, { style: 'currency', currency })
          .format(fromMinorUnits(amount, currency))}</span>}
      </li>)}
    </ul>}
  </section>;
}
