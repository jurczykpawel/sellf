'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatAdminDate } from '@/lib/timezone';
import type { DeliveryConsentRecord } from '@/lib/orders/delivery-consent-server';

/** What the buyer accepted before paying this order. */
export default function DeliveryConsentSection({ record }: { record?: DeliveryConsentRecord | null }) {
  const t = useTranslations('admin.deliveryConsent');
  const locale = useLocale();
  return (
    <div className="my-4 text-sm" data-testid="order-delivery-consent">
      <p className="font-medium text-sf-heading">{record?.required ? t('given', { date: formatAdminDate(record.acceptedAt, locale) }) : t('notRequired')}</p>
      {record?.required && record.items.map(item => (
        <p key={item.version} className="mt-1 text-sf-muted break-words">{locale === 'pl' ? '„' : '“'}{item.text}” ({item.productNames.join(', ')})</p>
      ))}
    </div>
  );
}
