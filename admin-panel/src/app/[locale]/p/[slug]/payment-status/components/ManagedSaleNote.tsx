import { useTranslations } from 'next-intl';

export default function ManagedSaleNote() {
  const t = useTranslations('paymentStatus');
  return <p className="mt-4 text-sm text-sf-body" data-testid="managed-sale-note">{t('managedSale')}</p>;
}
