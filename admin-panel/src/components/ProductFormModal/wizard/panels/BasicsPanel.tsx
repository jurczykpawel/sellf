'use client';

import React from 'react';
import {
  BasicInfoSection,
  PriceVatInline,
  SubscriptionSection,
  ProductTypeRadio,
} from '../../sections';
import { productFieldErrorMessage } from '../../field-error-message';
import { useLocale } from 'next-intl';
import type { ProductFormData, TranslationFunction } from '../../types';
import type { TaxMode } from '@/lib/actions/shop-config';

interface BasicsPanelProps {
  formData: ProductFormData;
  setFormData: React.Dispatch<React.SetStateAction<ProductFormData>>;
  t: TranslationFunction;
  nameInputRef: React.RefObject<HTMLInputElement | null>;
  slugModified: boolean;
  setSlugModified: (value: boolean) => void;
  currentDomain: string;
  generateSlug: (name: string) => string;
  fieldErrors?: Record<string, string>;
  setFieldErrors?: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  priceDisplayValue: string;
  setPriceDisplayValue: (value: string) => void;
  shopDefaultVatRate: number | null;
  taxMode?: TaxMode;
  /** True when editing an existing product — type radio is locked. */
  isEditing?: boolean;
}

export const BasicsPanel: React.FC<BasicsPanelProps> = ({
  formData,
  setFormData,
  t,
  nameInputRef,
  slugModified,
  setSlugModified,
  currentDomain,
  generateSlug,
  fieldErrors,
  setFieldErrors,
  priceDisplayValue,
  setPriceDisplayValue,
  shopDefaultVatRate,
  taxMode,
  isEditing,
}) => {
  const locale = useLocale();
  const uxType = formData.ux_product_type;
  const isLeadMagnet = uxType === 'lead-magnet';
  const isTipJar = uxType === 'tip-jar';
  const isSubscription = formData.product_type === 'subscription';
  const showPaidPriceInput = !isSubscription && !isLeadMagnet && !isTipJar;

  return (
    <div className="space-y-6">
      {/* A bundle is implicitly a one-time product — the type picker doesn't apply. */}
      {!formData.is_bundle && (
        <ProductTypeRadio
          formData={formData}
          setFormData={setFormData}
          isEditing={isEditing}
        />
      )}

      {fieldErrors?.product_type === 'bundle_component' && (
        <p id="product-type-error" role="alert" className="text-sm text-sf-danger">
          {productFieldErrorMessage(fieldErrors.product_type, locale)}
        </p>
      )}

      <BasicInfoSection
        formData={formData}
        setFormData={setFormData}
        t={t}
        nameInputRef={nameInputRef}
        slugModified={slugModified}
        setSlugModified={setSlugModified}
        currentDomain={currentDomain}
        generateSlug={generateSlug}
        fieldErrors={fieldErrors}
        setFieldErrors={setFieldErrors}
      />

      {/* A bundle cannot itself be a subscription — hide the subscription config. */}
      {!formData.is_bundle && (
        <SubscriptionSection formData={formData} setFormData={setFormData} t={t} fieldErrors={fieldErrors} />
      )}

      {isSubscription && !formData.is_bundle && (
        <PriceVatInline
          formData={formData}
          setFormData={setFormData}
          t={t}
          priceDisplayValue={priceDisplayValue}
          setPriceDisplayValue={setPriceDisplayValue}
          shopDefaultVatRate={shopDefaultVatRate}
          taxMode={taxMode}
          fieldErrors={fieldErrors}
          setFieldErrors={setFieldErrors}
          mode="subscription"
        />
      )}

      {showPaidPriceInput && (
        <PriceVatInline
          formData={formData}
          setFormData={setFormData}
          t={t}
          priceDisplayValue={priceDisplayValue}
          setPriceDisplayValue={setPriceDisplayValue}
          shopDefaultVatRate={shopDefaultVatRate}
          taxMode={taxMode}
          fieldErrors={fieldErrors}
          setFieldErrors={setFieldErrors}
        />
      )}

      {isTipJar && (
        <PriceVatInline
          formData={formData}
          setFormData={setFormData}
          t={t}
          priceDisplayValue={priceDisplayValue}
          setPriceDisplayValue={setPriceDisplayValue}
          shopDefaultVatRate={shopDefaultVatRate}
          taxMode={taxMode}
          fieldErrors={fieldErrors}
          setFieldErrors={setFieldErrors}
          mode="tip-jar"
        />
      )}

      {isLeadMagnet && (
        <p className="text-sm text-sf-info bg-sf-info-soft p-3 rounded">
          {t('productType.leadMagnetNotice')}
        </p>
      )}
    </div>
  );
};
