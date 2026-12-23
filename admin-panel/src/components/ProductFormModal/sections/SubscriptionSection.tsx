'use client';

import React from 'react';
import { useLocale } from 'next-intl';
import { currencyExponent } from '@/lib/currency/minor-units';
import { moneyAmountError } from '@/lib/currency/parse-money-input';
import { CURRENCIES, getCurrencySymbol } from '@/lib/constants';
import { MoneyInputError } from '@/components/MoneyInputError';
import { productFieldErrorMessage } from '@/components/ProductFormModal/field-error-message';
import { ModalSection } from '@/components/ui/Modal';
import type { SectionProps } from '@/components/ProductFormModal/types';

const INTERVALS: Array<{ value: 'month' | 'year'; label: string }> = [
  { value: 'month', label: 'month' },
  { value: 'year', label: 'year' },
];

export function SubscriptionSection({ formData, setFormData, t, fieldErrors = {} }: SectionProps & { fieldErrors?: Record<string, string> }) {
  const locale = useLocale();
  const isSubscription = formData.product_type === 'subscription';

  if (!isSubscription) return null;

  return (
    <ModalSection title={t('subscription.title', { defaultValue: 'Subscription' })}>
      <p className="text-xs text-sf-muted mb-3">
        {t('subscription.help', {
          defaultValue:
            'Subscription products bill on a recurring schedule. Set the recurring price, billing interval, and optional trial below.',
        })}
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label htmlFor="recurring_price" className="block text-sm font-medium text-sf-body mb-1">
            {t('subscription.recurringPrice', { defaultValue: 'Recurring price' })}
          </label>
          <div className="relative">
            {formData.currency !== 'PLN' && formData.currency !== 'CHF' && (
              <div className="absolute left-3 top-1/2 -translate-y-1/2 text-sf-muted pointer-events-none">
                {getCurrencySymbol(formData.currency)}
              </div>
            )}
            <input
              type="number"
              id="recurring_price"
              aria-invalid={!!fieldErrors.recurring_price}
              aria-describedby={fieldErrors.recurring_price ? 'recurring-price-error' : undefined}
              min="0"
              step={currencyExponent(formData.currency) === 0 ? "1" : "0.01"}
              value={formData.recurring_price ?? ''}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  recurring_price: e.target.value === '' ? null : parseFloat(e.target.value),
                }))
              }
              className={`w-full py-2 border-2 border-sf-border-medium bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent focus:border-transparent text-sm ${
                formData.currency !== 'PLN' && formData.currency !== 'CHF' ? 'pl-9' : 'pl-3'
              } pr-[4.5rem]`}
            />
            <select
              id="subscription_currency"
              value={formData.currency}
              onChange={(e) => setFormData((prev) => ({ ...prev, currency: e.target.value }))}
              className="absolute right-0 top-0 h-full w-[4.25rem] border-l border-sf-border bg-sf-raised px-2 text-xs font-medium text-sf-body focus:outline-none focus:ring-2 focus:ring-sf-accent"
            >
              {CURRENCIES.map((currency) => (
                <option key={currency.code} value={currency.code}>
                  {currency.code}
                </option>
              ))}
            </select>
          </div>
          {fieldErrors.recurring_price && <p id="recurring-price-error" role="alert" className="text-xs text-sf-danger">{productFieldErrorMessage('recurring_price', locale)}</p>}
          <MoneyInputError error={moneyAmountError(formData.recurring_price, formData.currency)} currency={formData.currency} />
          <p className="mt-1 text-xs text-sf-muted">
            {t('subscription.recurringPriceHelp', {
              defaultValue: 'Charged each billing period. Uses the product currency.',
            })}
          </p>
        </div>

        <div>
          <label htmlFor="billing_interval" className="block text-sm font-medium text-sf-body mb-1">
            {t('subscription.billingInterval', { defaultValue: 'Billing interval' })}
          </label>
          <div className="flex gap-2">
            <input
              type="number"
              id="billing_interval_count"
              min="1"
              step="1"
              value={formData.billing_interval_count ?? 1}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  billing_interval_count: Math.max(1, parseInt(e.target.value, 10) || 1),
                }))
              }
              className="w-20 px-3 py-2 border-2 border-sf-border-medium bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent focus:border-transparent text-sm"
            />
            <select
              id="billing_interval"
              value={formData.billing_interval ?? 'month'}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  billing_interval: e.target.value as 'month' | 'year',
                }))
              }
              className="flex-1 px-3 py-2 border-2 border-sf-border-medium bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent focus:border-transparent text-sm"
            >
              {INTERVALS.map((iv) => (
                <option key={iv.value} value={iv.value}>
                  {t(`subscription.interval.${iv.value}`, { defaultValue: iv.label })}
                </option>
              ))}
            </select>
          </div>
          <p className="mt-1 text-xs text-sf-muted">
            {t('subscription.billingIntervalHelp', {
              defaultValue: 'e.g. 1 month, 3 months, 1 year.',
            })}
          </p>
        </div>

        <div>
          <label htmlFor="trial_days" className="block text-sm font-medium text-sf-body mb-1">
            {t('subscription.trialDays', { defaultValue: 'Trial period (days)' })}
          </label>
          <input
            type="number"
            id="trial_days"
            aria-invalid={!!fieldErrors.trial_days}
            aria-describedby={fieldErrors.trial_days ? 'trial-days-error' : undefined}
            min="0"
            max="730"
            step="1"
            placeholder="0"
            value={formData.trial_days ?? ''}
            onChange={(e) =>
              setFormData((prev) => ({
                ...prev,
                trial_days: e.target.value === '' ? null : Number(e.target.value),
              }))
            }
            className="w-full px-3 py-2 border-2 border-sf-border-medium bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent focus:border-transparent text-sm"
          />
          {fieldErrors.trial_days && <p id="trial-days-error" role="alert" className="text-xs text-sf-danger">{productFieldErrorMessage('trial_days', locale)}</p>}
          <p className="mt-1 text-xs text-sf-muted">
            {t('subscription.trialDaysHelp', {
              defaultValue: 'Optional. 0 or empty = no trial. Max 730.',
            })}
          </p>
          <label htmlFor="payment_grace_days" className="mt-4 block text-sm font-medium text-sf-body mb-1">
            {t('subscription.paymentGraceDays')}
          </label>
          <input
            type="number"
            id="payment_grace_days"
            aria-invalid={!!fieldErrors.payment_grace_days}
            aria-describedby={fieldErrors.payment_grace_days ? 'payment-grace-days-error' : 'payment-grace-days-help'}
            min="0"
            max="90"
            step="1"
            placeholder="14"
            value={formData.payment_grace_days ?? ''}
            onChange={(e) =>
              setFormData((prev) => ({
                ...prev,
                payment_grace_days: e.target.value === '' ? null : Number(e.target.value),
              }))
            }
            className="w-full px-3 py-2 border-2 border-sf-border-medium bg-sf-input text-sf-heading focus:ring-2 focus:ring-sf-accent focus:border-transparent text-sm"
          />
          {fieldErrors.payment_grace_days && <p id="payment-grace-days-error" role="alert" className="text-xs text-sf-danger">{productFieldErrorMessage('payment_grace_days', locale)}</p>}
          <p id="payment-grace-days-help" className="mt-1 text-xs text-sf-muted">{t('subscription.paymentGraceDaysHelp')}</p>
        </div>
      </div>
    </ModalSection>
  );
}
