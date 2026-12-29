'use client';
/** Offline submission shares the checkout module and custom-field contracts. @see api/orders/bank-transfer */
import { SALE_UNITS_CODE } from '@/lib/checkout/sale-units';
import { BUMP_OFFER_ENDED } from '@/lib/checkout/bump-offer-code';
import { emailFormatProblem } from '@/lib/validations/email-format';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import CaptchaWidget from '@/components/captcha/CaptchaWidget';
import CustomCheckoutFieldsForm from '@/components/checkout/CustomCheckoutFieldsForm';
import DeliveryConsentFields, { type DeliveryConsentState } from '@/components/checkout/DeliveryConsent';
import { DELIVERY_CONSENT_CODE } from '@/lib/orders/delivery-consent';
import { shouldShowTosCheckbox } from '@/lib/checkout/tos-display';
import { useCaptcha } from '@/hooks/useCaptcha';
import { validateCheckoutModules } from '@/lib/checkout-modules/validate';
import { validateCustomFieldValues } from '@/lib/validations/custom-checkout-fields';
import { readBrowserAttribution } from '@/lib/attribution/browser';
import type { FieldError } from '@/lib/checkout-modules/registry';
import type { Product } from '@/types';
import type { CustomFieldDefinition, CustomFieldValues } from '@/lib/validations/custom-checkout-fields';
type CardSession = { clientSecret: string; bindingToken: string };
export default function BankTransferForm({ cardSession, onCardAnswer, shownUnitPrice, onPriceChange, consent, onSaleUnits, saleSoldOut, collectTermsOfService, termsAccepted: accepted, onTermsAcceptedChange: setAccepted, onProcessingChange, isGuest = true, disabled, moduleErrors, onModuleErrors, product, email, lockedEmail, onEmailChange, moduleValues, sessionId, bumpIds, shownBumpOffers, onBumpOffersEnded, couponCode, fields, values, onValuesChange }: {
  /** The card session this tab started, sent with the order so the server settles it first. */
  cardSession?(): Promise<CardSession | undefined>;
  /** True when the page takes over: the card payment has to be checked first. */
  onCardAnswer?(card: CardSession, status: number, code?: string): boolean;
  shownUnitPrice: number; onPriceChange(price: number): void;
  onSaleUnits(left: number): void; saleSoldOut: boolean;
  collectTermsOfService: boolean; isGuest?: boolean;
  consent?: DeliveryConsentState;
  termsAccepted: boolean; onTermsAcceptedChange(value: boolean): void; onProcessingChange?(value: boolean): void;
  moduleErrors?: FieldError[];
  disabled: boolean; onModuleErrors(errors: FieldError[]): void;
  product: Product; email: string; lockedEmail?: boolean; onEmailChange(value: string): void; moduleValues: Record<string, unknown>; sessionId: string | null;
  bumpIds: string[]; shownBumpOffers?: string[]; onBumpOffersEnded?(bumpProductIds: string[]): void; couponCode?: string; fields: CustomFieldDefinition[]; values: CustomFieldValues; onValuesChange(value: CustomFieldValues): void;
}) {
  const t = useTranslations('bankTransfer'), ct = useTranslations('checkout'), locale = useLocale(), captcha = useCaptcha();
  const showTos = shouldShowTosCheckbox(collectTermsOfService, isGuest);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  useEffect(() => { onProcessingChange?.(busy); }, [busy, onProcessingChange]);
  useEffect(() => () => onProcessingChange?.(false), [onProcessingChange]);
  const emailProblem = emailFormatProblem(email);
  const fixing = error === ct('profile.fixFields');
  const showSummary = !fixing || emailProblem || moduleErrors?.length || Object.keys(fieldErrors).length;
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (disabled || !captcha.token || busy || (showTos && !accepted)) return;
    const modules = validateCheckoutModules(product.checkout_profile, moduleValues, { locale, currency: product.currency, termsAccepted: accepted });
    onModuleErrors(modules.success ? [] : modules.errors);
    const answers = validateCustomFieldValues(fields, values, { requireAll: true });
    setFieldErrors(answers.ok ? {} : answers.errors);
    if (emailProblem || !modules.success || !answers.ok) { setError(ct('profile.fixFields')); return; }
    setBusy(true); setError('');
    let card: CardSession | undefined;
    try {
      const attribution = await readBrowserAttribution();
      card = await cardSession?.();
      const response = await fetch('/api/orders/bank-transfer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        shownUnitPrice, saleSoldOut: saleSoldOut || undefined, cardSession: card,
        productId: product.id, email, moduleValues, sessionId: sessionId ?? undefined, bumpProductIds: bumpIds, shownBumpOffers, couponCode,
        customFieldValues: values, termsAccepted: accepted, deliveryConsent: consent?.accepted, captchaToken: captcha.token, locale, attribution,
      }) });
      const result = await response.json();
      const checked = response.status === 409 && result.cardSession ? result.cardSession : card;
      if (checked && onCardAnswer?.(checked, response.status, result.code)) return;
      // Server module errors (422) land in the fields, the same way as in the online payment.
      if (response.status === 422 && Array.isArray(result.errors)) { onModuleErrors(result.errors); setError(ct('profile.fixFields')); captcha.reset(); setBusy(false); return; }
      if (!response.ok && result.fieldErrors) { setFieldErrors(result.fieldErrors); setError(ct('profile.fixFields')); captcha.reset(); setBusy(false); return; }
      // The summary shows the regular price now; the buyer places the order again.
      if (result.code === BUMP_OFFER_ENDED) { onBumpOffersEnded?.(result.endedBumpOffers); setError(ct('bumpOfferEnded')); captcha.reset(); setBusy(false); return; }
      if (result.code === DELIVERY_CONSENT_CODE) { consent?.refuse(result.deliveryConsent); captcha.reset(); setBusy(false); return; }
      if (result.code === 'price_changed') { onPriceChange(result.price); setError(ct('orderPriceChanged')); captcha.reset(); setBusy(false); return; }
      if (result.code === SALE_UNITS_CODE) { onSaleUnits(result.left); captcha.reset(); setBusy(false); return; }
      if (!response.ok) { setError(t(response.status === 429 ? 'limit' : 'orderError')); captcha.reset(); setBusy(false); return; }
      // A full load: GTM and Pixel started on the checkout stay in memory across a client-side navigation.
      window.location.assign(new URL(`${locale === 'pl' ? '/pl' : ''}/order/${encodeURIComponent(result.orderId)}/transfer?token=${encodeURIComponent(result.token)}`, window.location.origin));
    } catch {
      // No answer: the card session may be closed already.
      if (card) onCardAnswer?.(card, 0);
      setError(t('orderError')); captcha.reset(); setBusy(false);
    }
  }
  return <form onSubmit={submit} className="space-y-4 mt-4">
    <label className="block">Email<input type="email" aria-invalid={fixing && !!emailProblem} aria-describedby={fixing && emailProblem ? 'transfer-email-error' : undefined} required readOnly={lockedEmail} value={email} onChange={e => onEmailChange(e.target.value)} className="block w-full rounded-lg border border-sf-border bg-sf-input p-3" /></label>
    {fixing && emailProblem && <p id="transfer-email-error" role="alert" className="text-sf-danger">{ct(emailProblem === 'EMAIL_TOO_LONG' ? 'emailTooLong' : 'emailInvalidFormat')}</p>}
    <CustomCheckoutFieldsForm fields={fields} values={values} onChange={next => {
      onValuesChange(next);
      if (!fixing) return;
      const result = validateCustomFieldValues(fields, next, { requireAll: true });
      setFieldErrors(result.ok ? {} : result.errors);
    }} errors={fieldErrors} disabled={busy} />
    {showTos && <label className="flex gap-2"><input type="checkbox" required checked={accepted} onChange={e => setAccepted(e.target.checked)} /><span>{ct('iAgree')} <a className="underline" href={`${locale === 'pl' ? '/pl' : ''}/terms`} target="_blank" rel="noreferrer">{ct('termsOfService')}</a> {ct('and')} <a className="underline" href={`${locale === 'pl' ? '/pl' : ''}/privacy`} target="_blank" rel="noreferrer">{ct('privacyPolicy')}</a></span></label>}
    {consent && <DeliveryConsentFields consent={consent} />}
    <CaptchaWidget onVerify={captcha.onVerify} onError={captcha.onError} onTimeout={captcha.onTimeout} resetTrigger={captcha.resetTrigger} />
    {error && !!showSummary && <p role="alert" className="text-sf-danger">{error}</p>}
    <button disabled={disabled || busy || !captcha.token || (showTos && !accepted)} className="w-full rounded-xl bg-sf-accent-bg text-sf-inverse p-4 font-semibold disabled:opacity-50">{busy ? ct('processing') : t('placeOrder')}</button>
  </form>;
}
