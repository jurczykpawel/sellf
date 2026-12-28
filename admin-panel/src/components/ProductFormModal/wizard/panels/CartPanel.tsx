'use client';

import React from 'react';
import { CheckoutProfileSection } from '../../sections/CheckoutProfileSection';
import { CustomCheckoutFieldsSection, DeliveryConsentSection, LeadConsentSection } from '../../sections';
import type { ProductFormData, TranslationFunction } from '../../types';

interface CartPanelProps {
  productId?: string;
  formData: ProductFormData;
  setFormData: React.Dispatch<React.SetStateAction<ProductFormData>>;
  t: TranslationFunction;
}

/** What the buyer fills in before paying: buyer and seats, extra fields, lead-form consent. */
export const CartPanel: React.FC<CartPanelProps> = ({ productId, formData, setFormData, t }) => (
  <>
    <CheckoutProfileSection productId={productId} formData={formData} setFormData={setFormData} />
    <CustomCheckoutFieldsSection formData={formData} setFormData={setFormData} />
    <DeliveryConsentSection formData={formData} setFormData={setFormData} t={t} />
    <LeadConsentSection formData={formData} setFormData={setFormData} t={t} />
  </>
);
