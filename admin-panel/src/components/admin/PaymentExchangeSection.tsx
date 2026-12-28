'use client';
/** The saved conversion of an order: both currencies, the rate frozen at checkout, its margin, source and date. */
import { useLocale, useTranslations } from 'next-intl';
import { formatAdminDate } from '@/lib/timezone';
import type { PaymentTransaction } from '@/types/payment';

export default function PaymentExchangeSection({ transaction: tx }: { transaction: PaymentTransaction }) {
  const t = useTranslations('admin.payments.exchange'), locale = useLocale();
  if (!tx.base_currency || !tx.exchange_rate || !tx.exchange_rate_mid) return null;
  const money = (value: number, currency: string, digits?: number) => new Intl.NumberFormat(locale, { style: 'currency', currency,
    ...(digits && { minimumFractionDigits: 0, maximumFractionDigits: digits }) }).format(value);
  const currency = tx.currency.toUpperCase();
  const margin = new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 2 }).format((tx.exchange_margin_bps ?? 0) / 10000);
  return <section aria-label={t('title')} className="my-4 rounded-xl border border-sf-border bg-sf-base p-4 space-y-2">
    <h4 className="font-semibold text-sf-heading">{t('title')}</h4>
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-sf-muted">{t('paidCurrency')}</dt><dd>{currency}</dd>
      <dt className="text-sf-muted">{t('productCurrency')}</dt><dd>{tx.base_currency}</dd>
      <dt className="text-sf-muted">{t('rate')}</dt><dd>{money(1, tx.base_currency, 2)} = {money(Number(tx.exchange_rate), currency, 7)}</dd>
      <dt className="text-sf-muted">{t('midAndMargin')}</dt><dd>{money(Number(tx.exchange_rate_mid), currency, 7)} + {margin}</dd>
      <dt className="text-sf-muted">{t('source')}</dt><dd>{t(`sources.${tx.exchange_rate_source}`)}</dd>
      {tx.exchange_rate_at && <><dt className="text-sf-muted">{t('rateDate')}</dt><dd>{formatAdminDate(tx.exchange_rate_at, locale)}</dd></>}
    </dl>
  </section>;
}
