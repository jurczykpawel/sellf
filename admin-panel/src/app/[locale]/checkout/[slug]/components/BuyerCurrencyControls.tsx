'use client';

/** Currency choice, its explanation and the rate of the open order. @see src/hooks/useBuyerCurrency.ts */
import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatPrice } from '@/lib/constants';
import type { BuyerCurrency } from '@/hooks/useBuyerCurrency';

const LINK = 'font-medium text-sf-accent underline hover:text-sf-accent-hover disabled:opacity-50';
const NOTE = 'mt-4 border-l-4 border-sf-accent bg-sf-accent-soft p-3 text-sm text-sf-body';

/** "in euros"; an unknown code falls back to "in XYZ". */
export function useCurrencyPhrase() {
  const t = useTranslations('buyerCurrency');
  return (code: string) => t.has(`in.${code}`) ? t(`in.${code}`) : t('inOther', { code });
}

interface Props { buyer: BuyerCurrency; disabled?: boolean }

export function CurrencySelect({ buyer, disabled }: Props) {
  const t = useTranslations('buyerCurrency');
  const id = useId();
  if (!buyer.ready || buyer.options.length < 2) return null;
  return (
    <div className="flex items-center gap-2 text-sm">
      <label htmlFor={id} className="text-sf-muted">{t('label')}</label>
      <select id={id} value={buyer.currency} disabled={disabled} onChange={event => buyer.choose(event.target.value)}
        className="rounded-lg border border-sf-border bg-sf-input px-3 py-2 text-sf-heading focus:outline-none focus:ring-2 focus:ring-sf-accent disabled:opacity-50">
        {buyer.options.map(code => <option key={code} value={code}>{code}</option>)}
      </select>
    </div>
  );
}

export function CurrencyHint({ buyer }: Props) {
  const t = useTranslations('buyerCurrency');
  const phrase = useCurrencyPhrase();
  if (buyer.notice) {
    return <p role="alert" className={NOTE}>{t(buyer.notice.kind === 'amount' ? 'amountChanged' : 'unavailable',
      { currency: phrase(buyer.notice.currency), base: phrase(buyer.base) })}</p>;
  }
  if (!buyer.country) return null;
  return <p className={NOTE}>{t('hint', { currency: phrase(buyer.currency), base: phrase(buyer.base),
    country: t.has(`from.${buyer.country}`) ? t(`from.${buyer.country}`) : t('fromOther') })}</p>;
}

/** `baseTotal` is absent for a custom amount, which the buyer enters again. `taxAdded`: Stripe adds tax on top of `total`. */
export function CurrencySummary({ buyer, disabled, total, baseTotal, taxAdded, stripeTax }: Props & { stripeTax?: number; total: number; baseTotal: number | null; taxAdded: boolean }) {
  const t = useTranslations('buyerCurrency');
  const locale = useLocale();
  const checkout = useTranslations('checkout');
  const phrase = useCurrencyPhrase();
  if (!buyer.quote || !buyer.rateAt) return null;
  const money = (amount: number, currency: string, options: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency, ...options }).format(amount);
  return (
    <div className={`${NOTE} mb-4`} data-testid="buyer-currency-summary">
      <strong className="text-sf-heading">{t('paying', { currency: phrase(buyer.currency) })}</strong>{' '}
      {t('rate', {
        unit: money(1, buyer.base, { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
        rate: money(buyer.quote.rate, buyer.currency, { minimumSignificantDigits: 1, maximumSignificantDigits: 5 }),
        date: new Date(buyer.rateAt).toLocaleDateString(locale, { timeZone: 'UTC' }),
      })}{' '}
      {t(taxAdded ? 'taxAdded' : 'final', { amount: formatPrice(total, buyer.currency, locale) })}{' '}
      {stripeTax !== undefined && <span>{checkout('vat')} {formatPrice(stripeTax, buyer.currency, locale)}. </span>}
      <button type="button" className={LINK} disabled={disabled} onClick={() => buyer.choose(buyer.base)}>
        {t('payInBase', { base: phrase(buyer.base) })}{baseTotal !== null && ` (${formatPrice(baseTotal, buyer.base, locale)})`}
      </button>
    </div>
  );
}

export function TransferNotice({ buyer, disabled }: Props) {
  const t = useTranslations('buyerCurrency');
  const phrase = useCurrencyPhrase();
  return (
    <p role="note" className="my-4 border-l-4 border-sf-warning bg-sf-warning-soft p-3 text-sm text-sf-body">
      {t('transfer', { base: phrase(buyer.base) })}{' '}
      <button type="button" className={LINK} disabled={disabled} onClick={() => buyer.choose(buyer.base)}>{t('switchTo', { code: buyer.base })}</button>
    </p>
  );
}
