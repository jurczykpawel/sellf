'use client';

import React from 'react';
import { DELIVERY_CONSENT_MAX_LENGTH } from '@/lib/orders/delivery-consent';
import type { SectionProps } from '@/components/ProductFormModal/types';

/** The box the buyer ticks before paying. @see @/lib/orders/delivery-consent */
export function DeliveryConsentSection({ formData, setFormData, t }: SectionProps) {
  return (
    <fieldset className="space-y-3" data-testid="delivery-consent-section">
      <label className="flex items-start gap-3">
        <input type="checkbox" checked={formData.delivery_consent_required} onChange={e => { const checked = e.target.checked; setFormData(prev => ({ ...prev, delivery_consent_required: checked })); }} />
        <span className="text-sm font-medium">{t('deliveryConsent.label')}</span>
      </label>
      <p className="text-xs text-sf-muted">{t('deliveryConsent.help')}</p>
      {formData.delivery_consent_required && (['pl', 'en'] as const).map(lang => (
        <label key={lang} className="block text-sm">
          {t(lang === 'pl' ? 'deliveryConsent.textPl' : 'deliveryConsent.textEn')}
          <textarea rows={3} required maxLength={DELIVERY_CONSENT_MAX_LENGTH} value={formData[`delivery_consent_text_${lang}`]}
            onChange={e => { const value = e.target.value; setFormData(prev => ({ ...prev, [`delivery_consent_text_${lang}`]: value })); }}
            className="mt-1 w-full rounded border border-sf-border-medium bg-sf-input p-2" />
        </label>
      ))}
    </fieldset>
  );
}
