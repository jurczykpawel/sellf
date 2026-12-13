'use client';

import React from 'react';
import { useTranslations, useLocale } from 'next-intl';
import { formatRecurringProductPrice } from '@/lib/product-pricing-display';
import { formatPrice } from '@/lib/constants';
import type { PostPurchaseSectionProps } from '@/components/ProductFormModal/types';
import { ConversionBadge } from './ConversionBadge';

export function PostPurchaseSection({
  formData,
  setFormData,
  t,
  products,
  loadingProducts,
  currentProductId,
  oto,
  setOto,
}: PostPurchaseSectionProps) {
  const tCommon = useTranslations('common');
  const locale = useLocale();
  const priceLabel = (p: PostPurchaseSectionProps['products'][number]) => p.product_type === 'subscription'
    ? formatRecurringProductPrice(p, locale) ?? '—'
    : p.price === 0 ? t('free') : formatPrice(p.price, p.currency, locale);
  // Helper to detect if redirect URL points to an internal product
  const getSelectedProductFromUrl = () => {
    const url = formData.success_redirect_url || '';
    const match = url.match(/\/checkout\/([^/?]+)/);
    if (match) {
      const slug = match[1];
      return products.find(p => p.slug === slug) || null;
    }
    return null;
  };

  const selectedRedirectProduct = getSelectedProductFromUrl();
  const canShowOtoOption = selectedRedirectProduct && selectedRedirectProduct.price > 0 && selectedRedirectProduct.id !== currentProductId;

  const handleProductSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selectedSlug = e.target.value;
    if (!selectedSlug) {
      setFormData(prev => ({ ...prev, success_redirect_url: '' }));
      setOto(prev => ({ ...prev, productId: '', enabled: false }));
      return;
    }

    const selectedProduct = products.find(p => p.slug === selectedSlug);
    const currentUrl = formData.success_redirect_url || '';
    const queryParams = currentUrl.includes('?') ? currentUrl.split('?')[1] : '';
    const checkoutBase = '/checkout';
    const newUrl = `${checkoutBase}/${selectedSlug}${queryParams ? `?${queryParams}` : ''}`;

    setFormData(prev => ({ ...prev, success_redirect_url: newUrl }));

    if (selectedProduct && selectedProduct.price > 0) {
      setOto(prev => ({ ...prev, productId: selectedProduct.id }));
    } else {
      setOto(prev => ({ ...prev, productId: '', enabled: false }));
    }
  };

  const handleUrlChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setFormData(prev => ({ ...prev, success_redirect_url: value }));
    // Clear OTO if URL doesn't match a product
    const match = value.match(/\/checkout\/([^/?]+)/);
    if (!match) {
      setOto(prev => ({ ...prev, enabled: false, productId: '' }));
    }
  };

  const handleHideBumpChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const isChecked = e.target.checked;
    const currentUrl = formData.success_redirect_url || '';

    try {
      const isRelative = currentUrl.startsWith('/');
      const baseUrl = 'http://dummy.com';
      const urlObj = new URL(currentUrl, baseUrl);

      if (isChecked) {
        urlObj.searchParams.set('hide_bump', 'true');
      } else {
        urlObj.searchParams.delete('hide_bump');
      }

      const newUrlString = isRelative
        ? urlObj.pathname + urlObj.search
        : urlObj.toString();

      setFormData(prev => ({ ...prev, success_redirect_url: newUrlString }));
    } catch {
      if (isChecked && !currentUrl.includes('hide_bump=true')) {
        const separator = currentUrl.includes('?') ? '&' : '?';
        setFormData(prev => ({ ...prev, success_redirect_url: `${currentUrl}${separator}hide_bump=true` }));
      } else if (!isChecked) {
        setFormData(prev => ({ ...prev, success_redirect_url: currentUrl.replace(/[?&]hide_bump=true/, '') }));
      }
    }
  };

  const handleCheckboxChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, checked } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: checked
    }));
  };

  return (
    <div className="space-y-4">
      <h4 className="text-sm font-medium text-sf-heading">{t('postPurchase.title')}</h4>
      <div className="space-y-4">
        {/* Product Selection */}
        <div className="space-y-3">
          <label htmlFor="oto-redirect-product" className="block text-sm font-medium text-sf-body">
            {t('postPurchase.redirectProduct', { defaultValue: 'Redirect to product' })}
            <span className="text-xs text-sf-muted ml-1">({t('postPurchase.optional')})</span>
          </label>

          <select id="oto-redirect-product"
            value={selectedRedirectProduct?.slug || ''}
            onChange={handleProductSelect}
            className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
            disabled={loadingProducts}
          >
            <option value="">{loadingProducts ? tCommon('loading') : t('postPurchase.selectProductPlaceholder')}</option>
            {products
              .filter(p => p.id !== currentProductId)
              .map(p => (
                <option key={p.id} value={p.slug}>
                  {p.icon} {p.name} — {priceLabel(p)}
                </option>
              ))
            }
          </select>

          {/* Show selected product info */}
          {selectedRedirectProduct && (
            <div className="flex items-center gap-3 p-3 bg-sf-accent-soft border border-sf-accent/20">
              <span className="text-2xl">{selectedRedirectProduct.icon}</span>
              <div className="flex-1">
                <p className="font-medium text-sf-heading">{selectedRedirectProduct.name}</p>
                <p className="text-sm text-sf-muted">
                  {priceLabel(selectedRedirectProduct)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleProductSelect({ target: { value: '' } } as React.ChangeEvent<HTMLSelectElement>)}
                className="p-1 text-sf-muted hover:text-sf-body"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}

          {/* Custom URL */}
          <div className="relative">
            <input
              type="text"
              id="success_redirect_url"
              name="success_redirect_url"
              aria-label={t('postPurchase.redirectUrl')}
              value={formData.success_redirect_url || ''}
              onChange={handleUrlChange}
              className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
              placeholder={t('postPurchase.redirectUrlPlaceholder')}
            />
          </div>
          <p className="text-xs text-sf-muted">
            {t('postPurchase.redirectUrlHelp')}
          </p>
        </div>

        {/* Options (only show when redirect is set) */}
        {formData.success_redirect_url && (
          <div className="space-y-3 pt-3 border-t border-sf-border">
            <div className="flex items-center">
              <input
                type="checkbox"
                id="hide_bump"
                checked={formData.success_redirect_url?.includes('hide_bump=true') || false}
                onChange={handleHideBumpChange}
                className="h-4 w-4 text-sf-accent focus:ring-sf-accent border-sf-border rounded"
              />
              <label htmlFor="hide_bump" className="ml-3 block text-sm text-sf-body cursor-pointer">
                {t('postPurchase.hideBump')}
              </label>
            </div>

            <div className="flex items-center">
              <input
                type="checkbox"
                id="pass_params_to_redirect"
                name="pass_params_to_redirect"
                checked={formData.pass_params_to_redirect}
                onChange={handleCheckboxChange}
                className="h-4 w-4 text-sf-accent focus:ring-sf-accent border-sf-border rounded"
              />
              <label htmlFor="pass_params_to_redirect" className="ml-3 block text-sm text-sf-body cursor-pointer">
                {t('postPurchase.passParams')}
              </label>
            </div>
          </div>
        )}

        {/* OTO Option - Only show when internal product is selected */}
        {canShowOtoOption && (
          <div className="pt-4 border-t border-sf-border">
            {/* OTO Toggle */}
            <div className="flex items-center justify-between p-4 bg-sf-accent-soft border border-sf-border-accent">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-sf-accent-soft flex items-center justify-center">
                  <svg className="w-5 h-5 text-sf-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <div>
                  <p className="font-medium text-sf-heading flex items-center gap-2">
                    {t('oto.addDiscount', { defaultValue: 'Add time-limited discount' })}
                    <ConversionBadge label={t('conversionBadge.oto')} />
                  </p>
                  <p className="text-xs text-sf-muted">
                    {t('oto.addDiscountDesc', { defaultValue: 'Offer "{product}" at a special price', product: selectedRedirectProduct?.name })}
                  </p>
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  aria-label={t('oto.addDiscount')}
                  checked={oto.enabled}
                  onChange={(e) => {
                    setOto(prev => ({
                      ...prev,
                      enabled: e.target.checked,
                      productId: e.target.checked && selectedRedirectProduct ? selectedRedirectProduct.id : prev.productId
                    }));
                  }}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-sf-raised peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-sf-accent rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-sf-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-sf-accent-bg"></div>
              </label>
            </div>

            {/* OTO Configuration */}
            {oto.enabled && (
              <div className="mt-4 space-y-4 p-4 bg-sf-raised border-2 border-sf-border-medium">
                {/* Discount Configuration */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="oto-discount-type" className="block text-sm font-medium text-sf-body mb-2">
                      {t('oto.discountType', { defaultValue: 'Discount Type' })}
                    </label>
                    <select id="oto-discount-type"
                      value={oto.discountType}
                      onChange={(e) => setOto(prev => ({ ...prev, discountType: e.target.value as 'percentage' | 'fixed' }))}
                      className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
                    >
                      <option value="percentage">{t('oto.percentage', { defaultValue: 'Percentage (%)' })}</option>
                      <option value="fixed">{t('oto.fixed', { defaultValue: 'Fixed Amount' })}</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="oto-discount-value" className="block text-sm font-medium text-sf-body mb-2">
                      {t('oto.discountValue', { defaultValue: 'Discount Value' })}
                    </label>
                    <div className="relative">
                      <input id="oto-discount-value"
                        type="number"
                        value={oto.discountValue}
                        onChange={(e) => setOto(prev => ({ ...prev, discountValue: Math.max(0, Number(e.target.value)) }))}
                        min="0"
                        max={oto.discountType === 'percentage' ? 100 : undefined}
                        className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading pr-10"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sf-muted">
                        {oto.discountType === 'percentage' ? '%' : formData.currency}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Duration */}
                <div>
                  <label htmlFor="oto-duration" className="block text-sm font-medium text-sf-body mb-2">
                    {t('oto.duration', { defaultValue: 'Offer Duration' })}
                  </label>
                  <div className="flex items-center gap-3">
                    <input id="oto-duration"
                      type="number"
                      value={oto.durationMinutes}
                      onChange={(e) => setOto(prev => ({ ...prev, durationMinutes: Math.max(1, Math.min(1440, Number(e.target.value))) }))}
                      min="1"
                      max="1440"
                      className="w-24 px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
                    />
                    <span className="text-sm text-sf-body">
                      {t('oto.minutes', { defaultValue: 'minutes' })}
                    </span>
                    <div className="flex gap-2 ml-auto">
                      {[5, 15, 30, 60].map(mins => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setOto(prev => ({ ...prev, durationMinutes: mins }))}
                          className={`px-2 py-1 text-xs ${oto.durationMinutes === mins
                            ? 'bg-sf-accent-bg text-white'
                            : 'bg-sf-raised text-sf-body hover:bg-sf-hover'
                          }`}
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Preview Box */}
                <div className="p-3 bg-sf-accent-soft border border-sf-border-accent">
                  <p className="text-sm text-sf-accent">
                    <span className="font-medium">{t('oto.preview', { defaultValue: 'Preview:' })}</span>{' '}
                    {t('oto.previewText', {
                      defaultValue: 'After purchasing this product, customer will see a {discount} discount on "{product}" for {duration} minutes.',
                      discount: oto.discountType === 'percentage' ? `${oto.discountValue}%` : formatPrice(oto.discountValue, formData.currency, locale),
                      product: selectedRedirectProduct?.name || 'selected product',
                      duration: oto.durationMinutes
                    })}
                  </p>
                </div>

                {/* Downsell Branch */}
                <div className="mt-2 pt-4 border-t border-sf-border">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h4 className="text-sm font-semibold text-sf-heading">
                        {t('oto.downsellTitle', { defaultValue: 'Add downsell offer (when declined)' })}
                      </h4>
                      <p className="text-xs text-sf-muted mt-1">
                        {t('oto.downsellDescription', { defaultValue: 'If the buyer declines the upsell, redirect them to a cheaper alternative with its own coupon.' })}
                      </p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
                      <input
                        type="checkbox"
                        aria-label={t('oto.downsellTitle')}
                        className="sr-only peer"
                        checked={oto.downsellEnabled}
                        onChange={(e) => setOto(prev => ({ ...prev, downsellEnabled: e.target.checked }))}
                      />
                      <div className="w-11 h-6 bg-sf-raised peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-sf-accent rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-sf-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-sf-accent-bg"></div>
                    </label>
                  </div>

                  {oto.downsellEnabled && (
                    <div className="mt-4 space-y-4">
                      {/* Downsell product picker */}
                      <div>
                        <label htmlFor="oto-downsell-product" className="block text-sm font-medium text-sf-body mb-2">
                          {t('oto.downsellProduct', { defaultValue: 'Downsell product' })}
                        </label>
                        <select id="oto-downsell-product"
                          value={oto.downsellProductId}
                          onChange={(e) => setOto(prev => ({ ...prev, downsellProductId: e.target.value }))}
                          disabled={loadingProducts}
                          className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
                        >
                          <option value="">{t('oto.selectDownsellPlaceholder', { defaultValue: 'Select downsell product...' })}</option>
                          {products
                            .filter(p => p.id !== currentProductId && p.id !== oto.productId && p.price > 0)
                            .map(p => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({formatPrice(p.price, p.currency, locale)})
                              </option>
                            ))}
                        </select>
                      </div>

                      {/* Downsell discount config */}
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="oto-downsell-discount-type" className="block text-sm font-medium text-sf-body mb-2">
                            {t('oto.discountType', { defaultValue: 'Discount Type' })}
                          </label>
                          <select id="oto-downsell-discount-type"
                            value={oto.downsellDiscountType}
                            onChange={(e) => setOto(prev => ({ ...prev, downsellDiscountType: e.target.value as 'percentage' | 'fixed' }))}
                            className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
                          >
                            <option value="percentage">{t('oto.percentage', { defaultValue: 'Percentage (%)' })}</option>
                            <option value="fixed">{t('oto.fixed', { defaultValue: 'Fixed Amount' })}</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="oto-downsell-discount-value" className="block text-sm font-medium text-sf-body mb-2">
                            {t('oto.discountValue', { defaultValue: 'Discount Value' })}
                          </label>
                          <div className="relative">
                            <input id="oto-downsell-discount-value"
                              type="number"
                              value={oto.downsellDiscountValue}
                              onChange={(e) => setOto(prev => ({ ...prev, downsellDiscountValue: Math.max(0, Number(e.target.value)) }))}
                              min="0"
                              max={oto.downsellDiscountType === 'percentage' ? 100 : undefined}
                              className="w-full px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading pr-10"
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sf-muted">
                              {oto.downsellDiscountType === 'percentage' ? '%' : formData.currency}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Downsell duration */}
                      <div>
                        <label htmlFor="oto-downsell-duration" className="block text-sm font-medium text-sf-body mb-2">
                          {t('oto.duration', { defaultValue: 'Offer Duration' })}
                        </label>
                        <div className="flex items-center gap-3">
                          <input id="oto-downsell-duration"
                            type="number"
                            value={oto.downsellDurationMinutes}
                            onChange={(e) => setOto(prev => ({ ...prev, downsellDurationMinutes: Math.max(1, Math.min(1440, Number(e.target.value))) }))}
                            min="1"
                            max="1440"
                            className="w-24 px-3 py-2.5 border-2 border-sf-border-medium focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent bg-sf-input text-sf-heading"
                          />
                          <span className="text-sm text-sf-body">
                            {t('oto.minutes', { defaultValue: 'minutes' })}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Info when no product selected */}
        {!formData.success_redirect_url && (
          <div className="p-3 bg-sf-raised border-2 border-sf-border-medium">
            <p className="text-sm text-sf-muted">
              {t('postPurchase.noRedirectInfo', { defaultValue: 'Select a product above to create a sales funnel with optional time-limited discount (OTO).' })}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
