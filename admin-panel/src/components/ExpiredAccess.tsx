'use client';

import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { renewalPrice } from '@/lib/access/renewal-price';
import { checkoutUrl } from '@/lib/utils/product-urls';
import type { ExpiredEntry } from '@/lib/access/expired';

export default function ExpiredAccess({ entry }: { entry: ExpiredEntry }) {
  const locale = useLocale();
  const t = useTranslations('accessRenewal');
  const product = useTranslations('productView');
  const { offer, reason, closed, expires } = entry;
  const date = useSyncExternalStore(() => () => {},
    () => new Date(expires).toLocaleString(locale, { dateStyle: 'long', timeStyle: 'short' }), () => '');
  const price = offer && renewalPrice(offer.shown_unit_price, offer.currency, locale);
  const label = offer && price ? t('renew', { days: offer.shown_days, price: entry.net ? t('net', { price }) : price })
    : reason === 'free_available' ? t('free_available') : reason === 'disabled' && !closed ? product('purchaseAgain') : null;
  return <div className="flex flex-1 flex-col gap-3 text-sm text-sf-body">
    {reason !== 'disputed' && date && <time dateTime={expires} className="font-semibold text-sf-warning">
      {t('until', { date })}
    </time>}
    {closed && <p>{t('closed')}</p>}
    {reason && !['sale_ended','free_available'].includes(reason) &&
      <p>{t(reason === 'disputed' || reason === 'payment_pending' || reason === 'disabled' || reason === 'read_error' ? reason : 'unavailable')}</p>}
    {label && <Link href={checkoutUrl(entry.slug, locale) + (offer ? '/renew' : '')}
      className="mt-auto flex min-h-12 items-center justify-center rounded-xl bg-sf-accent-bg px-4 py-3 text-center font-semibold text-white hover:opacity-90">{label}</Link>}
  </div>;
}
