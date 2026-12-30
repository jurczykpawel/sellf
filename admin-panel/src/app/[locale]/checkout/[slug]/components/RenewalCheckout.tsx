'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { renewalPrice, renewalQuote } from '@/lib/access/renewal-price';
import type { RenewalQuote } from '@/lib/access/expired';
import type { RenewalRefusal } from '@/lib/orders/renewal-checkout';
import PaidProductForm from './PaidProductForm';
import PaymentCheck from './PaymentCheck';
import type { ProductPurchaseViewProps } from './ProductPurchaseView';

export default function RenewalCheckout({ renewal, ...props }: ProductPurchaseViewProps & { renewal: RenewalQuote }) {
  const t = useTranslations('accessRenewal');
  const locale = useLocale();
  const [refusal, setRefusal] = useState<RenewalRefusal>();
  const [checking, setChecking] = useState(false);
  const { product } = props;
  if (checking) return <div className="mx-auto min-h-screen max-w-lg px-4 py-20">
    <PaymentCheck productId={product.id} slug={product.slug} attempt={null} onClosed={() => window.location.reload()} />
  </div>;
  const changed = refusal?.code === 'renewal_changed' && refusal.offer;
  if (refusal && !changed) return <div className="mx-auto min-h-screen max-w-lg space-y-6 px-6 py-24 text-center text-sf-heading">
    {refusal.code === 'renewal_pending' ? <>
      <p role="alert">{t('pending')}</p>
      <button type="button" className="rounded-xl bg-sf-accent-bg px-5 py-3 font-semibold text-white hover:opacity-90"
        onClick={() => setChecking(true)}>{t('close')}</button>
    </> : <p role="alert">{t('unavailable')}</p>}
    <Link className="block text-sf-accent underline" href={`/${locale}/my-products`}>{t('back')}</Link>
  </div>;

  const quote = changed ? renewalQuote(changed) : renewal;
  const price = renewalPrice(quote.shown_unit_price, quote.currency, locale);
  return <>
    {changed && <p role="alert" className="mx-auto max-w-xl rounded-xl bg-sf-warning-soft p-5 text-center text-sf-warning">
      {t('changed')} {t('renew', { days: quote.shown_days, price: product.price_includes_vat === false && !product.vat_exempt ? t('net', { price }) : price })}
    </p>}
    <PaidProductForm {...props} key={JSON.stringify(quote)} renewal={quote} onRenewalRefused={setRefusal}
      product={{ ...product, price: quote.shown_unit_price, currency: quote.currency, sale_price: null,
        sale_quantity_limit: null, available_until: null, auto_grant_duration_days: quote.shown_days }} />
  </>;
}
