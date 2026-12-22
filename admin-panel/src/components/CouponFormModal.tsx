/**
 * Coupon Form Modal Component
 * 
 * 🤖 AI MAINTAINER NOTE:
 * Modern glassmorphism UI for creating/editing coupons.
 * CRITICAL LOGIC:
 * - Percentage discounts MUST have NULL currency (database constraint).
 * - 'Exclude Order Bumps' is only available for global coupons (no product restrictions).
 * - Email restrictions are used for 'Smart Auto-Apply' on the checkout page.
 */

'use client';

import { isValidEmailFormat } from '@/lib/validations/email-format';
import { currencyExponent } from '@/lib/currency/minor-units';
import React, { useState, useEffect, useRef } from 'react';
import { AffiliateCouponEditor } from '@/components/affiliates/products/Settings';
import { Coupon, CouponFormData } from '@/types/coupon';
import { Product } from '@/types';
import { getMyShopConfig } from '@/lib/actions/shop-config';
import { CURRENCIES } from '@/lib/constants';
import { useLocale, useTranslations } from 'next-intl';
import { moneyAmountError } from '@/lib/currency/parse-money-input';
import { productsBelowMinimumWithCoupon } from '@/lib/payment/minimum-charge';
import { couponValueError } from '@/lib/coupons/validate-value';
import { MoneyInputError } from '@/components/MoneyInputError';
import BaseModal from '@/components/ui/BaseModal';

interface CouponFormModalProps {
  products: Product[];
  editingCoupon: Coupon | null;
  onSubmit: (formData: any) => Promise<void>;
  onClose: () => void;
  isSubmitting: boolean;
  /** Control that opened the form; focus returns to it on close (the loading layer held focus meanwhile). */
  returnFocusTo?: HTMLElement | null;
}

const CouponFormModal: React.FC<CouponFormModalProps> = ({
  products,
  editingCoupon,
  onSubmit,
  onClose,
  isSubmitting,
  returnFocusTo,
}) => {
  const t = useTranslations('admin.coupons');
  const locale = useLocale();
  const currencyNames = new Intl.DisplayNames([locale], { type: 'currency' });
  const [defaultCurrency, setDefaultCurrency] = useState('USD');
  const [currencyLoaded, setCurrencyLoaded] = useState(false);

  const buildFormData = (coupon: typeof editingCoupon): Partial<CouponFormData> => coupon
    ? {
        code: coupon.code,
        name: coupon.name || '',
        discount_type: coupon.discount_type as 'percentage' | 'fixed' | 'set_price',
        discount_value: coupon.discount_value,
        currency: coupon.currency || defaultCurrency,
        is_active: coupon.is_active,
        exclude_order_bumps: coupon.exclude_order_bumps || false,
        usage_limit_global: coupon.usage_limit_global,
        usage_limit_per_user: coupon.usage_limit_per_user ?? null,
        allowed_product_ids: (coupon.allowed_product_ids as string[]) || [],
        allowed_emails: (coupon.allowed_emails as string[]) || [],
        expires_at: coupon.expires_at ? new Date(coupon.expires_at).toISOString().split('T')[0] : null,
      }
    : {
        code: '',
        name: '',
        discount_type: 'percentage',
        discount_value: 0,
        currency: defaultCurrency,
        is_active: true,
        usage_limit_global: null,
        usage_limit_per_user: 1,
        allowed_product_ids: [],
        allowed_emails: [],
        exclude_order_bumps: false,
      };

  const [formData, setFormData] = useState<Partial<CouponFormData>>(() => buildFormData(editingCoupon));
  // Warn the seller when the coupon would leave a paid price under the Stripe minimum (W146 B6);
  // checkout then charges the minimum instead of the discounted price.
  const belowMinimum = productsBelowMinimumWithCoupon(products.filter(p => p.product_type !== 'subscription'), {
    discount_type: formData.discount_type ?? 'percentage', discount_value: Number.isFinite(formData.discount_value) ? formData.discount_value ?? 0 : 0,
    currency: formData.currency, allowed_product_ids: formData.allowed_product_ids,
  });
  const [emailInput, setEmailInput] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const [rejections, setRejections] = useState(0);
  useEffect(() => {
    if (!rejections) return;
    const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    field?.scrollIntoView?.({ block: 'center' });
    field?.focus();
  }, [rejections]);
  const [emailAttempted, setEmailAttempted] = useState(false);
  const nameInvalid = (formData.name?.length ?? 0) > 200;
  const emailInvalid = (emailInput.trim() !== '' && !isValidEmailFormat(emailInput.trim())) || !!formData.allowed_emails?.some(email => !isValidEmailFormat(email));
  const emailError = (emailAttempted || rejections > 0) && emailInvalid;
  const [submitted, setSubmitted] = useState(false);
  const codeInvalid = !/^[A-Za-z0-9_-]{1,50}$/.test(formData.code || '');
  const valueInvalid = couponValueError(formData.discount_type || '', formData.discount_value ?? NaN, formData.currency || defaultCurrency) !== null;
  const invalidLimit = (value: number | null | undefined, max: number) => value != null && (!Number.isInteger(value) || value < 1 || value > max);
  const globalLimitInvalid = invalidLimit(formData.usage_limit_global, 10000000);
  const userLimitInvalid = invalidLimit(formData.usage_limit_per_user, 10000);
  const codeError = (submitted || Boolean(formData.code)) && codeInvalid;
  const valueError = (submitted || Boolean(formData.discount_value)) && valueInvalid;
  useEffect(() => {
    let active = true;
    void getMyShopConfig().then(config => {
      if (!active) return;
      const currency = config?.default_currency || 'USD';
      setDefaultCurrency(currency);
      if (!editingCoupon?.currency) setFormData(previous => ({ ...previous, currency }));
    }).catch(error => { console.error('[CouponFormModal] Failed to load shop currency:', error); }).finally(() => { if (active) setCurrencyLoaded(true); });
    return () => { active = false; };
  }, [editingCoupon]);

  // Re-sync local form when parent swaps `editingCoupon`. setState-during-render
  // replaces the previous useEffect+setState cascade (https://react.dev/learn/you-might-not-need-an-effect).
  const [trackedCoupon, setTrackedCoupon] = useState(editingCoupon);
  if (editingCoupon !== trackedCoupon) {
    setTrackedCoupon(editingCoupon);
    setFormData(buildFormData(editingCoupon));
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitted(true);
    if (!currencyLoaded) return;
    if (codeInvalid || valueInvalid || globalLimitInvalid || userLimitInvalid || nameInvalid || emailInvalid) { setRejections(count => count + 1); return; }
    if (!e.currentTarget.reportValidity()) return;
    
    // Ensure currency is null for percentage discounts to satisfy DB constraint
    const submitData = { ...formData };
    if (submitData.discount_type === 'percentage') {
      submitData.currency = null;
    }
    
    await onSubmit(submitData);
  };

  const addEmail = () => {
    setEmailAttempted(true);
    if (!isValidEmailFormat(emailInput.trim())) return;
    if (emailInput.trim() && !formData.allowed_emails?.includes(emailInput.trim())) {
      setFormData(prev => ({
        ...prev,
        allowed_emails: [...(prev.allowed_emails || []), emailInput.trim()]
      }));
      setEmailInput('');
    }
  };

  const removeEmail = (email: string) => {
    setFormData(prev => ({
      ...prev,
      allowed_emails: prev.allowed_emails?.filter(e => e !== email)
    }));
  };

  const toggleProduct = (productId: string) => {
    const current = formData.allowed_product_ids || [];
    const newProducts = current.includes(productId)
      ? current.filter(id => id !== productId)
      : [...current, productId];
    setFormData(prev => ({ ...prev, allowed_product_ids: newProducts }));
  };

  return (
    <BaseModal
      isOpen
      onClose={onClose}
      returnFocusTo={returnFocusTo}
      labelledBy="coupon-form-title"
      size="lg"
      showCloseButton={false}
      closeOnBackdropClick={false}
      closeOnEscape={!isSubmitting}
      className="border-2 border-sf-border-medium"
    >
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="p-6 border-b border-sf-border bg-sf-deep/50">
          <h2 id="coupon-form-title" className="text-2xl font-bold text-sf-heading">
            {editingCoupon ? t('edit') : t('create')}
          </h2>
          <p className="text-sf-muted mt-1">
            {t('description')}
          </p>
        </div>

        <div className="px-6 pt-6"><AffiliateCouponEditor couponId={editingCoupon?.id} /></div>

        <form ref={formRef} noValidate onSubmit={handleSubmit} className="p-6 space-y-8">
          {/* Section: Basic Info */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-sf-heading uppercase tracking-wider border-b border-sf-border pb-2">
              {t('form.basicInfo')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="coupon-code" className="block text-sm font-medium text-sf-body mb-1">{t('form.codeLabel')} <span className="text-sf-danger">*</span></label>
                <div className="relative">
                  <input
                    id="coupon-code"
                    type="text"
                    value={formData.code}
                    onChange={e => setFormData({ ...formData, code: e.target.value })}
                    aria-invalid={codeError}
                    aria-describedby={codeError ? 'coupon-code-error' : undefined}
                    className="w-full pl-10 pr-4 py-2 border-2 border-sf-border-medium font-mono tracking-wide focus:ring-2 focus:ring-sf-accent bg-sf-input text-sf-heading"
                    placeholder={t('form.codePlaceholder')}
                    required
                  />
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <svg className="h-5 w-5 text-sf-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                    </svg>
                  </div>
                </div>
                {codeError && <p id="coupon-code-error" role="alert" className="mt-1 text-xs text-sf-danger">{t('form.codeInvalid')}</p>}
              </div>
              <div>
                <label htmlFor="coupon-name" className="block text-sm font-medium text-sf-body mb-1">{t('form.nameLabel')}</label>
                <input
                  type="text"
                  id="coupon-name"
                  maxLength={200}
                  aria-invalid={nameInvalid}
                  aria-describedby={nameInvalid ? 'coupon-name-error' : undefined}
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-4 py-2 border-2 border-sf-border-medium focus:ring-2 focus:ring-sf-accent bg-sf-input text-sf-heading"
                  placeholder={t('form.namePlaceholder')}
                />
                {nameInvalid && <p id="coupon-name-error" role="alert" className="mt-1 text-xs text-sf-danger">{t('form.nameInvalid')}</p>}
              </div>
            </div>
          </div>

          {/* Section: Discount Configuration */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-sf-heading uppercase tracking-wider border-b border-sf-border pb-2">
              {t('form.discountValue')}
            </h3>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2 grid grid-cols-2 gap-4">
                <div 
                  onClick={() => setFormData({ ...formData, discount_type: 'percentage', currency: null as any })}
                  className={`cursor-pointer border p-3 text-center transition-all ${
                    formData.discount_type === 'percentage'
                      ? 'border-sf-accent bg-sf-accent-soft ring-1 ring-sf-accent'
                      : 'border-sf-border hover:border-sf-accent bg-sf-base'
                  }`}
                >
                  <div className={`text-sm font-bold ${formData.discount_type === 'percentage' ? 'text-sf-accent' : 'text-sf-heading'}`}>{t('percentage')} (%)</div>
                </div>
                <div 
                  onClick={() => setFormData({ ...formData, discount_type: 'fixed', currency: formData.currency || defaultCurrency })}
                  className={`cursor-pointer border p-3 text-center transition-all ${
                    formData.discount_type === 'fixed'
                      ? 'border-sf-accent bg-sf-accent-soft ring-1 ring-sf-accent'
                      : 'border-sf-border hover:border-sf-accent bg-sf-base'
                  }`}
                >
                  <div className={`text-sm font-bold ${formData.discount_type === 'fixed' ? 'text-sf-accent' : 'text-sf-heading'}`}>{t('fixed')} ({formData.currency || defaultCurrency})</div>
                </div>
                <button type="button" onClick={() => setFormData({ ...formData, discount_type: 'set_price', currency: formData.currency || defaultCurrency })}
                  aria-pressed={formData.discount_type === 'set_price'} className="border p-3 text-center text-sm font-bold text-sf-heading">
                  {t('setPrice')}
                </button>
              </div>

              <div>
                <label htmlFor="coupon-value" className="block text-sm font-medium text-sf-body mb-1">
                  {formData.discount_type === 'set_price' ? t('setPrice') : formData.discount_type === 'percentage' ? t('percentage') : t('fixed')} <span className="text-sf-danger">*</span>
                </label>
                <div className="relative">
                  <input
                    id="coupon-value"
                    type="number"
                    name="discount_value"
                    aria-invalid={valueError}
                    aria-describedby={valueError ? 'coupon-value-error' : undefined}
                    min="0"
                    step={formData.discount_type === 'percentage' || currencyExponent(formData.currency || defaultCurrency) === 0 ? "1" : "0.01"}
                    max={formData.discount_type === 'percentage' ? "100" : undefined}
                    value={formData.discount_value}
                    onChange={e => setFormData({ ...formData, discount_value: parseFloat(e.target.value) })}
                    className="w-full px-4 py-2 border-2 border-sf-border-medium focus:ring-2 focus:ring-sf-accent bg-sf-input text-sf-heading pr-8"
                    required
                  />
                  <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                    <span className="text-sf-muted">
                      {formData.discount_type === 'percentage' ? '%' : ''}
                    </span>
                  </div>
                </div>
                {valueError && <p id="coupon-value-error" role="alert" className="mt-1 text-xs text-sf-danger">{t(formData.discount_type === 'percentage' ? 'form.percentageInvalid' : 'form.valueInvalid')}</p>}
                {formData.discount_type !== 'percentage' && (
                  <MoneyInputError error={moneyAmountError(formData.discount_value, formData.currency || defaultCurrency)} currency={formData.currency || defaultCurrency} />
                )}
                {belowMinimum.length > 0 && (
                  <p role="status" className="mt-1 text-xs text-sf-warning">
                    {t('minimumWarning', { count: belowMinimum.length, products: belowMinimum.slice(0, 5).join(', ') })}
                  </p>
                )}
              </div>

              {formData.discount_type !== 'percentage' && (
                <div>
                  <label htmlFor="couponCurrency" className="block text-sm font-medium text-sf-body mb-1">{t('form.currency')}</label>
                  <select
                    id="couponCurrency"
                    disabled={!currencyLoaded}
                    value={formData.currency || ''}
                    onChange={e => setFormData({ ...formData, currency: (e.target.value || null) as any })}
                    className="w-full px-4 py-2 border-2 border-sf-border-medium focus:ring-2 focus:ring-sf-accent bg-sf-input text-sf-heading"
                  >
                    <option value="">{t('form.anyCurrency')}</option>
                    {CURRENCIES.map(c => (
                      <option key={c.code} value={c.code}>
                        {c.code} ({currencyNames.of(c.code)})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* Section: Limits & Validity */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-sf-heading uppercase tracking-wider border-b border-sf-border pb-2">
              {t('form.limitations')}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              <div>
                <label htmlFor="coupon-usage-limit" className="block text-sm font-medium text-sf-body mb-1">{t('form.usageLimit')}</label>
                <input
                  id="coupon-usage-limit"
                  type="number"
                  min="1"
                  max="10000000"
                  aria-invalid={globalLimitInvalid}
                  aria-describedby={globalLimitInvalid ? "coupon-global-limit-error" : "coupon-global-limit-hint"}
                  value={formData.usage_limit_global ?? ''}
                  onChange={e => setFormData({ ...formData, usage_limit_global: e.target.value ? Number(e.target.value) : null })}
                  className="w-full px-4 py-2 border-2 border-sf-border-medium focus:ring-2 focus:ring-sf-accent bg-sf-input text-sf-heading"
                  placeholder=""
                />
                {globalLimitInvalid && <p id="coupon-global-limit-error" role="alert" className="mt-1 text-xs text-sf-danger">{t('form.limitInvalid', { max: 10000000 })}</p>}
                <p id="coupon-global-limit-hint" className="mt-1 text-xs text-sf-muted">{t('form.unlimited')}</p>
              </div>
              <div>
                <label htmlFor="coupon-user-limit" className="block text-sm font-medium text-sf-body mb-1">{t('form.perUserLimit')}</label>
                <input
                  id="coupon-user-limit"
                  type="number"
                  min="1"
                  max="10000"
                  aria-invalid={userLimitInvalid}
                  aria-describedby={userLimitInvalid ? "coupon-user-limit-error" : "coupon-user-limit-hint"}
                  value={formData.usage_limit_per_user ?? ''}
                  onChange={e => setFormData({ ...formData, usage_limit_per_user: e.target.value ? Number(e.target.value) : null })}
                  className="w-full px-4 py-2 border-2 border-sf-border-medium focus:ring-2 focus:ring-sf-accent bg-sf-input text-sf-heading"
                  placeholder=""
                />
                {userLimitInvalid && <p id="coupon-user-limit-error" role="alert" className="mt-1 text-xs text-sf-danger">{t('form.limitInvalid', { max: 10000 })}</p>}
                <p id="coupon-user-limit-hint" className="mt-1 text-xs text-sf-muted">{t('form.perUserLimitHint')}</p>
              </div>
              <div>
                <label htmlFor="coupon-valid-until" className="block text-sm font-medium text-sf-body mb-1">{t('form.validUntil')}</label>
                <input
                  id="coupon-valid-until"
                  type="date"
                  value={formData.expires_at || ''}
                  onChange={e => setFormData({ ...formData, expires_at: e.target.value || null })}
                  className="w-full px-4 py-2 border-2 border-sf-border-medium focus:ring-2 focus:ring-sf-accent bg-sf-input text-sf-heading"
                />
              </div>
            </div>
          </div>

          {/* Section: Restrictions */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-sf-heading uppercase tracking-wider border-b border-sf-border pb-2">
              {t('form.restrictions')}
            </h3>
            
            {/* Products */}
            <div>
              <label className="block text-sm font-medium text-sf-body mb-2">{t('form.productRestriction')}</label>
              <p className="text-xs text-sf-muted mb-2">{t('form.productRestrictionHelp')}</p>
              <div className="border-2 border-sf-border-medium p-3 max-h-40 overflow-y-auto space-y-2 bg-sf-deep/50">
                {products.length === 0 ? (
                  <p className="text-sm text-sf-muted">{t('noActiveProducts')}</p>
                ) : (
                  products.map(product => (
                    <label key={product.id} className="flex items-center space-x-3 p-2 hover:bg-sf-hover cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.allowed_product_ids?.includes(product.id)}
                        onChange={() => toggleProduct(product.id)}
                        className="w-4 h-4 rounded border-sf-border text-sf-accent focus:ring-sf-accent"
                      />
                      <span className="text-sm text-sf-body">{product.name}</span>
                    </label>
                  ))
                )}
              </div>
            </div>

            {/* Exclude Order Bumps (Global Coupons only) */}
            {(!formData.allowed_product_ids || formData.allowed_product_ids.length === 0) && (
              <div className="bg-sf-warning-soft border border-sf-warning/20 p-3">
                <label className="flex items-center space-x-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.exclude_order_bumps || false}
                    onChange={e => setFormData({ ...formData, exclude_order_bumps: e.target.checked })}
                    className="w-4 h-4 rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                  />
                  <div>
                    <span className="text-sm font-medium text-sf-heading">{t('form.excludeOrderBumps')}</span>
                    <p className="text-xs text-sf-muted">
                      {t('form.excludeOrderBumpsHelp')}
                    </p>
                  </div>
                </label>
              </div>
            )}

            {/* Emails */}
            <div>
              <label htmlFor="coupon-email" className="block text-sm font-medium text-sf-body mb-2">{t('form.emailRestriction')}</label>
              <div className="flex space-x-2 mb-3">
                <input
                  type="email"
                  id="coupon-email"
                  aria-invalid={emailError}
                  aria-describedby={emailError ? 'coupon-email-error' : undefined}
                  value={emailInput}
                  onChange={e => setEmailInput(e.target.value)}
                  className="flex-1 px-4 py-2 border-2 border-sf-border-medium focus:ring-2 focus:ring-sf-accent bg-sf-input text-sf-heading"
                  placeholder={t('form.emailPlaceholder')}
                  onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), addEmail())}
                />
                <button
                  type="button"
                  onClick={addEmail}
                  className="px-4 py-2 bg-sf-raised hover:bg-sf-hover text-sf-body transition-colors"
                >
                  {t('form.add')}
                </button>
              </div>
              {emailError && <p id="coupon-email-error" role="alert" className="mb-2 text-xs text-sf-danger">{t('form.emailInvalid')}</p>}
              <div className="flex flex-wrap gap-2 min-h-[32px]">
                {formData.allowed_emails && formData.allowed_emails.length > 0 ? (
                  formData.allowed_emails.map(email => (
                    <span key={email}
                      aria-invalid={!isValidEmailFormat(email)}
                      aria-describedby={emailError && !isValidEmailFormat(email) ? 'coupon-email-error' : undefined}
                      className={`inline-flex items-center px-3 py-1 text-xs font-medium border ${!isValidEmailFormat(email) ? 'bg-sf-danger-soft text-sf-danger border-sf-danger' : 'bg-sf-accent-soft text-sf-accent border-sf-accent/30'}`}>
                      {email}
                      <button
                        type="button"
                        onClick={() => removeEmail(email)}
                        className="ml-2 h-4 w-4 inline-flex items-center justify-center hover:bg-sf-accent/20 transition-colors"
                      >
                        ×
                      </button>
                    </span>
                  ))
                ) : (
                  <p className="text-xs text-sf-muted italic">{t('form.emailHelp')}</p>
                )}
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-between pt-6 border-t border-sf-border mt-8">
            <div className="flex items-center space-x-3">
              <input
                type="checkbox"
                id="isActive"
                checked={formData.is_active}
                onChange={e => setFormData({ ...formData, is_active: e.target.checked })}
                className="w-5 h-5 rounded border-sf-border text-sf-accent focus:ring-sf-accent"
              />
              <label htmlFor="isActive" className="text-sm font-medium text-sf-body cursor-pointer">
                {t('form.activeLabel')}
              </label>
            </div>

            <div className="flex space-x-3">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting || !currencyLoaded}
                className="px-5 py-2.5 text-sf-body hover:bg-sf-hover transition-colors font-medium disabled:opacity-50"
              >
                {t('form.cancel')}
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !currencyLoaded}
                className="px-6 py-2.5 bg-sf-accent-bg text-white hover:bg-sf-accent-hover transition-colors font-medium disabled:opacity-50"
              >
                {isSubmitting ? t('form.saving') : (editingCoupon ? t('form.update') : t('form.save'))}
              </button>
            </div>
          </div>
        </form>
      </div>
    </BaseModal>
  );
};

export default CouponFormModal;
