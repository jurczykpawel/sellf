'use client';

import React from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { mergedRenewal } from '@/lib/api/dto/product';
import { renewalPrice } from '@/lib/access/renewal-price';
import { currencyExponent, minimumChargeAmount } from '@/lib/currency/minor-units';
import { getEffectiveUnitPrice } from '@/lib/services/omnibus';
import type { AccessSectionProps } from '@/components/ProductFormModal/types';

export function AccessSection({
  formData,
  setFormData,
  t,
}: AccessSectionProps) {
  const locale = useLocale();
  const r = useTranslations('accessRenewal');
  const { currency, renewal_enabled: enabled, renewal_price: price, renewal_duration_days: days } = formData;
  const inherited = getEffectiveUnitPrice(formData);
  const mismatch = price != null && formData.renewalPriceCurrency !== currency;
  const problem = mergedRenewal.safeParse({ ...formData, renewal_enabled: true }).error?.issues[0]?.path[0];
  const blocked = problem === 'renewal_enabled' || problem === 'auto_grant_duration_days';
  const money = (value: number) => renewalPrice(value, currency, locale);
  const amount = money(price ?? inherited);
  const net = !formData.vat_exempt && (!formData.price_includes_vat || formData.price === 0);
  const input = 'mt-1 min-h-11 w-full rounded-lg border border-sf-border-medium bg-sf-input px-3 text-base text-sf-heading focus-visible:ring-2 focus-visible:ring-sf-accent';
  return (
    <div className="space-y-4">
        <div>
          <label htmlFor="auto-grant-duration" className="block text-sm font-medium text-sf-body mb-2">
            {t('defaultAccessDuration')}
            <span className="text-xs text-sf-muted ml-1">({t('optional')})</span>
          </label>
          <input
            type="number"
            id="auto-grant-duration"
            name="auto_grant_duration_days"
            value={formData.auto_grant_duration_days || ''}
            onChange={(e) => setFormData(prev => ({
              ...prev,
              auto_grant_duration_days: e.target.value ? Number(e.target.value) : null
            }))}
            min="1"
            className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
            placeholder={t('durationPlaceholder')}
          />
          <p className="mt-1 text-xs text-sf-muted">
            {t('accessExpireAfter')}
          </p>
        </div>

        <div className="bg-sf-warning-soft border border-sf-warning/20 p-4">
          <div className="flex items-start">
            <div className="flex-shrink-0">
              <svg className="h-5 w-5 text-sf-warning" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
              </svg>
            </div>
            <div className="ml-3">
              <h4 className="text-sm font-medium text-sf-warning">{t('autoGrantDurationTitle')}</h4>
              <p className="text-sm text-sf-warning mt-1">
                {t('autoGrantDurationDescription')}
              </p>
            </div>
          </div>
        </div>
        <fieldset className="space-y-3 rounded-xl border border-sf-border bg-sf-raised p-4 text-sm text-sf-heading">
          <legend className="px-1 text-lg font-bold">{r('title')}</legend>
          <label className="flex min-h-11 items-center gap-3 font-semibold">
            <input type="checkbox" name="renewal_enabled" checked={!!enabled} disabled={blocked && !enabled}
              className="size-5 shrink-0 accent-sf-accent" aria-describedby="renewal-note"
              onChange={e => setFormData(prev => ({ ...prev, renewal_enabled: e.target.checked }))} />
            {r('enable')}
          </label>
          {(enabled || mismatch) && <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>{r('price', { currency })}
                <input type="number" inputMode="decimal" name="renewal_price" className={input}
                  aria-describedby="renewal-note" aria-invalid={mismatch || problem === 'renewal_price'}
                  min={minimumChargeAmount(currency)} max={99999999} step={10 ** -currencyExponent(currency)}
                  placeholder={String(inherited)} value={price ?? ''} onChange={e => setFormData(prev => ({
                    ...prev, renewal_price: e.target.value ? Number(e.target.value) : null, renewalPriceCurrency: currency,
                  }))} />
              </label>
              <label>{r('duration')}
                <input type="number" inputMode="numeric" name="renewal_duration_days" min={1} max={3650} className={input}
                  aria-describedby="renewal-note" aria-invalid={problem === 'renewal_duration_days'}
                  placeholder={String(formData.auto_grant_duration_days ?? '')} value={days ?? ''}
                  onChange={e => setFormData(prev => ({ ...prev, renewal_duration_days: e.target.value ? Number(e.target.value) : null }))} />
              </label>
            </div>
            <p className="text-sf-muted">{r('inherit')}</p>
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" name="renewal_after_sale" checked={!!formData.renewal_after_sale} className="size-5 shrink-0 accent-sf-accent"
                onChange={e => setFormData(prev => ({ ...prev, renewal_after_sale: e.target.checked }))} />
              {r('after')}
            </label>
          </>}
          <p id="renewal-note" role="status" className="font-medium empty:hidden">
            {mismatch ? r('currency', { currency }) : blocked ? r(problem) : !enabled ? null
              : problem === 'renewal_price' ? r('renewal_price', { min: money(minimumChargeAmount(currency)) })
              : problem ? r('renewal_duration_days')
              : r('example', { price: net ? r('net', { price: amount }) : amount, days: days ?? formData.auto_grant_duration_days! })}
          </p>
        </fieldset>
    </div>
  );
}
