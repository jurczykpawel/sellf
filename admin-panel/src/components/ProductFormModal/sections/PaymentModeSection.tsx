'use client';

/** Payment mode of a product and, for Managed Payments, what the buyer gets (Stripe tax code) and the cost. */
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatPrice } from '@/lib/constants';
import { createClient } from '@/lib/supabase/client';
import { MANAGED_TAX_CODES } from '@/lib/stripe/managed-tax-codes';
import { MANAGED_TAX_CODE_NAMES } from '@/lib/stripe/managed-tax-code-names';
import { managedFormProblem } from '../sales-mode';
import type { Product } from '@/types';
import type { SectionProps } from '../types';

/** Popular categories, shown by name; the rest of Stripe's list sits behind "another category". */
export const POPULAR_TAX_CODES = {
  courseStream: 'txcd_20060158', courseDownload: 'txcd_20060258', ebook: 'txcd_10302000',
  files: 'txcd_10503000', software: 'txcd_10202000',
} as const;

interface Props extends Omit<SectionProps, 't'> {
  shopEnabled: boolean;
  taxMode: string;
  price: number;
  products: Product[];
  productId?: string;
  errors?: Record<string, string>;
}

export function PaymentModeSection({ formData, setFormData, shopEnabled, taxMode, price, products, productId, errors }: Props) {
  const t = useTranslations('paymentMode');
  const refusals = useTranslations('managedCheckout');
  const locale = useLocale();
  const managed = formData.sales_mode === 'managed';
  const popular = Object.values(POPULAR_TAX_CODES) as string[];
  const [other, setOther] = useState(false);
  const showOther = other || (!!formData.stripe_tax_code && !popular.includes(formData.stripe_tax_code));
  const [mismatch, setMismatch] = useState<string[]>([]);
  useEffect(() => {
    if (!productId) return;
    let active = true;
    createClient().then(async supabase => {
      const { data } = await supabase.from('order_bumps').select('main_product_id,bump_product_id')
        .or(`main_product_id.eq.${productId},bump_product_id.eq.${productId}`);
      if (active && data) setMismatch(data.map((row: { main_product_id: string; bump_product_id: string }) => row.main_product_id === productId ? row.bump_product_id : row.main_product_id));
    }).catch(() => {});
    return () => { active = false; };
  }, [productId]);

  if (!shopEnabled && !managed) return null;

  const problem = !shopEnabled ? 'MANAGED_PAYMENTS_DISABLED' : managedFormProblem(formData, taxMode, products, mismatch);
  const set = (next: Partial<typeof formData>) => setFormData(prev => ({ ...prev, ...next }));
  const cardFee = Math.round(price * 1.5 + 100) / 100;
  const linkFee = Math.round(price * 3.5) / 100;
  const money = (value: number) => formatPrice(value, formData.currency, locale);
  const option = 'flex gap-3 items-start p-3 border-2 border-sf-border-medium has-checked:border-sf-accent has-checked:bg-sf-accent-soft';

  return (
    <fieldset className="mt-6 space-y-3 text-sm" aria-invalid={!!(errors?.sales_mode || errors?.stripe_tax_code) || undefined} tabIndex={-1}>
      <legend className="mb-2 font-semibold text-sf-heading">{t('title')}</legend>
      {(['direct', 'managed'] as const).map(mode => {
        const disabled = mode === 'managed' && !!problem && !managed;
        return (
          <label key={mode} className={`${option} ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
            <input type="radio" name="sales_mode" className="mt-1" checked={(formData.sales_mode ?? 'direct') === mode}
              disabled={disabled || (mode === 'managed' && !shopEnabled)} onChange={() => set({ sales_mode: mode })} />
            <span><b className="text-sf-heading">{t(mode)}</b><br /><span className="text-sf-muted">{t(`${mode}Help`)}</span></span>
          </label>
        );
      })}
      {problem && <p role="alert" className="border-l-4 border-sf-warning bg-sf-warning-soft p-3">{refusals(problem)}</p>}
      {managed && <>
        <label className="block font-medium text-sf-body">{t('whatBuyerGets')}
          <select value={showOther ? 'other' : formData.stripe_tax_code ?? ''} aria-invalid={!!errors?.stripe_tax_code || undefined}
            onChange={e => { setOther(e.target.value === 'other'); set({ stripe_tax_code: e.target.value === 'other' ? null : e.target.value || null }); }}
            className="mt-1 w-full border-2 border-sf-border-medium bg-sf-input px-3 py-2 text-sf-heading">
            <option value="">{t('choose')}</option>
            {Object.entries(POPULAR_TAX_CODES).map(([key, code]) => <option key={code} value={code}>{t(`categories.${key}`)}</option>)}
            <option value="other">{t('otherCategory')}</option>
          </select>
        </label>
        {showOther && (
          <label className="block font-medium text-sf-body">{t('stripeCategory')}
            <select value={formData.stripe_tax_code ?? ''} onChange={e => set({ stripe_tax_code: e.target.value || null })}
              className="mt-1 w-full border-2 border-sf-border-medium bg-sf-input px-3 py-2 text-sf-heading">
              <option value="">{t('choose')}</option>
              {[...MANAGED_TAX_CODES].map(code => <option key={code} value={code}>{MANAGED_TAX_CODE_NAMES[code] ?? code} ({code})</option>)}
            </select>
          </label>
        )}
        {errors?.stripe_tax_code && <p role="alert" className="text-sf-danger">{t('chooseCategory')}</p>}
        <p className="border-l-4 border-sf-warning bg-sf-warning-soft p-3">{t('cardOnly')}</p>
        {price > 0 && (
          <div className="border-2 border-sf-border-medium p-3" data-testid="managed-cost">
            <p className="font-semibold text-sf-heading">{t('costTitle', { price: money(price) })}</p>
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
              {formData.currency === 'PLN' && <><dt>{t('cardFee')}</dt><dd>{money(cardFee)}</dd></>}
              <dt>{t('linkFee')}</dt><dd>{money(linkFee)}</dd>
              {formData.currency === 'PLN' && <><dt className="font-semibold">{t('totalFees')}</dt><dd className="font-semibold">{money(Math.round((cardFee + linkFee) * 100) / 100)}</dd></>}
            </dl>
            <p className="mt-2 text-xs text-sf-muted">{t('priceList')}</p>
          </div>
        )}
      </>}
    </fieldset>
  );
}
