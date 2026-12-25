'use client';

import DeliveryConsentFields, { type DeliveryConsentState } from '@/components/checkout/DeliveryConsent';
import { DELIVERY_CONSENT_CODE } from '@/lib/orders/delivery-consent';
import { SALE_UNITS_CODE } from '@/lib/checkout/sale-units';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations, useLocale } from 'next-intl';
import { PaymentElement, useCheckoutElements } from '@stripe/react-stripe-js/checkout';
import { BUYER_FULL_NAME_MAX_LENGTH } from '@/lib/payment/buyer-details';
import { storedCheckoutProfileSchema } from '@/lib/checkout-modules/profile';
import CheckoutProfileFields from '@/components/checkout/CheckoutProfileFields';
import { formatPrice } from '@/lib/constants';
import { formatBillingIntervalLabel } from '@/lib/product-pricing-display';
import { shouldShowTosCheckbox } from '@/lib/checkout/tos-display';
import { isExternalConsentMode, settleConsentLevel } from '@/lib/consent/browser';
import { useTracking } from '@/hooks/useTracking';
import DemoCheckoutNotice from '@/components/DemoCheckoutNotice';
import InvoiceSection from '@/components/checkout/InvoiceSection';
import { useInvoiceSection } from '@/hooks/useInvoiceSection';
import PaymentFormSkeleton from '@/components/checkout/PaymentFormSkeleton';
import CustomCheckoutFieldsForm from '@/components/checkout/CustomCheckoutFieldsForm';
import { getTrialDays } from '@/lib/checkout/trial-display';
import TrialTerms from '@/components/checkout/TrialTerms';
import { validateCustomFieldValues } from '@/lib/validations/custom-checkout-fields';
import type { ReactNode } from 'react';
import type { useInvoiceData } from '@/hooks/useInvoiceData';
import type { useCheckoutProfileValues } from '@/components/checkout/CheckoutProfileFields';
import type { StripePaymentElementOptions } from '@stripe/stripe-js';
import type { Product } from '@/types';
import type { OrderBumpWithProduct } from '@/types/order-bump';
import { paymentElementWallets } from '@/lib/checkout/payment-element-wallets';
import type { ExpressCheckoutConfig } from '@/types/payment-config';
import type { PricingResult } from '@/hooks/usePricing';
import type { TaxMode } from '@/lib/actions/shop-config';
import type { CustomFieldDefinition, CustomFieldValues } from '@/lib/validations/custom-checkout-fields';

type ServerUpdateRunner = (update: () => Promise<unknown>) => Promise<void>;
type StripeState = ReturnType<typeof useCheckoutElements>;
type StripeCheckout = Extract<StripeState, { type: 'success' }>['checkout'];

interface StripeFieldsProps {
  options: StripePaymentElementOptions;
  onStateChange(type: StripeState['type'], checkout: StripeCheckout | null, elementReady: boolean): void;
  onRegisterServerUpdate?: (runner: ServerUpdateRunner | null) => void;
}

/** The only part tied to one Stripe session: it mounts again with every new session and reports its state to the form. */
function StripeFields({ options, onStateChange, onRegisterServerUpdate }: StripeFieldsProps) {
  const t = useTranslations('checkout');
  const state = useCheckoutElements();
  const checkout = state.type === 'success' ? state.checkout : null;
  const [elementReady, setElementReady] = useState(false);
  useLayoutEffect(() => { onStateChange(state.type, checkout, elementReady); }, [state.type, checkout, elementReady, onStateChange]);
  useLayoutEffect(() => () => onStateChange('loading', null, false), [onStateChange]);
  useEffect(() => {
    if (!checkout || !onRegisterServerUpdate) return;
    onRegisterServerUpdate(async update => {
      const result = await checkout.runServerUpdate(update);
      if (result.type === 'error') throw new Error(t('createSessionError'));
    });
    return () => onRegisterServerUpdate(null);
  }, [checkout, onRegisterServerUpdate, t]);
  return <PaymentElement options={options} onReady={() => setElementReady(true)} />;
}

interface CustomPaymentFormProps {
  /** Puts the Stripe fields inside the provider of the current session; everything else here outlives a session. */
  renderInSession?: (stripeFields: ReactNode) => ReactNode;
  product: Product;
  /** The signed-in buyer's address; a guest has none. */
  accountEmail?: string;
  /** The address in the form: from the link, remembered or typed by the guest. */
  email?: string;
  invoice: ReturnType<typeof useInvoiceData>;
  profileForm: ReturnType<typeof useCheckoutProfileValues>;
  profileHandled?: boolean;
  onEmailChange(value: string): void;
  /** The guest left the field: a session opened with another address must be opened again with this one. */
  onEmailCommit?(value: string): void;
  bumpProducts?: OrderBumpWithProduct[];
  selectedBumpIds?: Set<string>;
  onChangeAccount?: () => void;
  customAmountError?: string | null;
  quantityInvalid?: boolean;
  cartUpdating?: boolean;
  cartSignature?: string;
  clientSecret?: string;
  bindingToken?: string;
  sessionDeadline?: number;
  onConfirmationChange?: (pending: boolean) => void;
  onProcessingChange?: (processing: boolean) => void;
  pricing: PricingResult;
  paymentMethodOrder?: string[];
  expressCheckoutConfig?: ExpressCheckoutConfig;
  taxMode?: TaxMode;
  collectTermsOfService: boolean;
  /** Shop setting: offer a different invoice recipient (institutions, always with a NIP). */
  collectInvoiceRecipient?: boolean;
  termsAccepted: boolean;
  consent?: DeliveryConsentState;
  onTermsAcceptedChange(value: boolean): void;
  isGuest?: boolean;
  customFieldDefs?: CustomFieldDefinition[];
  customFieldValues?: CustomFieldValues;
  onCustomFieldValuesChange?: (next: CustomFieldValues) => void;
  customFieldErrors?: Record<string, string>;
  /** Field error codes to show beside the custom fields (client check or server reply). */
  onCustomFieldErrorsChange?: (errors: Record<string, string>) => void;
  /** The applied discount code was used up before payment; the parent drops it and re-prices. */
  onCouponUnavailable?: () => void;
  /** The sale price has only `left` units free for this buyer. */
  onSaleUnits?: (left: number) => void;
  onSessionExpired?: () => void;
  trialDays?: number | null;
  /** The typed address already had this product's trial. */
  onTrialUsed?: (email: string) => void;
  onRegisterServerUpdate?: (runner: ServerUpdateRunner | null) => void;
}

export default function CustomPaymentForm({
  renderInSession = stripeFields => stripeFields,
  product,
  accountEmail, email,
  invoice, profileForm, profileHandled, onEmailChange, onEmailCommit,
  bumpProducts = [],
  selectedBumpIds = new Set(),
  onChangeAccount,
  customAmountError, quantityInvalid = false, cartUpdating = false, cartSignature,
  clientSecret,
  bindingToken, sessionDeadline,
  onConfirmationChange, onProcessingChange,
  pricing,
  paymentMethodOrder,
  expressCheckoutConfig,
  taxMode,
  collectTermsOfService,
  collectInvoiceRecipient = false,
  termsAccepted,
  consent,
  onTermsAcceptedChange: setTermsAccepted,
  isGuest = true,
  customFieldDefs = [],
  customFieldValues = {},
  onCustomFieldValuesChange,
  customFieldErrors,
  onCustomFieldErrorsChange,
  onCouponUnavailable, onSaleUnits, onSessionExpired, onRegisterServerUpdate,
  trialDays: buyerTrialDays, onTrialUsed,
}: CustomPaymentFormProps) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  const { track } = useTracking();
  const stripeCheckout = useRef<StripeCheckout | null>(null);
  const [stripeState, setStripeState] = useState<StripeState['type']>('loading');
  const [paymentElementReady, setPaymentElementReady] = useState(false);
  const handleStripeState = useCallback<StripeFieldsProps['onStateChange']>((type, checkout, elementReady) => {
    stripeCheckout.current = checkout;
    setStripeState(type);
    setPaymentElementReady(elementReady);
  }, []);

  const isSubscription = product.product_type === 'subscription';
  const [showSupporterName, setShowSupporterName] = useState(false);
  const isTipJar = product.checkout_template === 'tip-jar';
  const trialDays = buyerTrialDays === undefined ? getTrialDays(product) : buyerTrialDays;
  const intervalLabel = isSubscription
    ? formatBillingIntervalLabel(product.billing_interval, product.billing_interval_count, locale)
    : '';

  const [linkEmail, setLinkEmail] = useState(email || '');
  const [previousEmail, setPreviousEmail] = useState(email);
  if (email !== previousEmail) {
    setPreviousEmail(email);
    setLinkEmail(email ?? '');
  }
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const emailMismatch = !!(accountEmail && linkEmail && linkEmail.toLowerCase() !== accountEmail.toLowerCase());

  const showTos = shouldShowTosCheckbox(collectTermsOfService, isGuest);
  const [isProcessing, setIsProcessing] = useState(false);
  useEffect(() => { onProcessingChange?.(isProcessing); }, [isProcessing, onProcessingChange]);
  useEffect(() => () => onProcessingChange?.(false), [onProcessingChange]);
  const paymentInputPending = !paymentElementReady || quantityInvalid;
  const paymentLoading = paymentInputPending && stripeState !== 'error';
  const [errorMessage, setErrorMessage] = useState('');
  const [emailError, setEmailError] = useState('');
  // A refused "Pay" moves focus to the first field to fix, else to the error message (REG-rc4-C U2).
  const formRef = useRef<HTMLFormElement>(null);
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (!refusals) return;
    const form = formRef.current;
    (form?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? form?.querySelector<HTMLElement>('#checkout-payment-error'))?.focus();
  }, [refusals]);
  const refuse = (message?: string) => {
    if (message) setErrorMessage(message);
    setRefusals(count => count + 1);
  };
  const [sessionExpired, setSessionExpired] = useState(false);
  // Expiry and messages belong to one session; what the buyer typed or ticked stays.
  const [messagesFor, setMessagesFor] = useState(clientSecret);
  if (clientSecret !== messagesFor) {
    setMessagesFor(clientSecret);
    setSessionExpired(false);
    setErrorMessage('');
    setEmailError('');
  }
  const currentCart = useRef({ cartSignature, quantityInvalid });
  const submitting = useRef(false);
  useLayoutEffect(() => { currentCart.current = { cartSignature, quantityInvalid }; }, [cartSignature, quantityInvalid]);
  useEffect(() => {
    if (sessionDeadline === undefined || isProcessing) return;
    const remaining = sessionDeadline - performance.now();
    const timer = setTimeout(() => setSessionExpired(true), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [sessionDeadline, isProcessing]);

  // Invoice / NIP logic
  const parsedProfile = storedCheckoutProfileSchema.safeParse(product.checkout_profile);
  const profile = parsedProfile.success ? parsedProfile.data : null;
  const { errors: moduleErrors, setErrors: setModuleErrors } = profileForm;
  // The "check the marked fields" summary lasts only while a field is marked (an import or edit can fix them all).
  const shownError = errorMessage === t('profile.fixFields') && moduleErrors.length === 0 ? '' : errorMessage;
  // Invoice section of the standard checkout; a saved profile company opens it filled in.
  const invoiceSection = useInvoiceSection({
    // A subscription has no order row to keep a recipient on, so it never offers one.
    recipientEnabled: collectInvoiceRecipient && !isSubscription,
    prefill: !profile && (invoice.nip || invoice.companyName)
      ? { taxId: invoice.nip, companyName: invoice.companyName, address: invoice.address, postalCode: invoice.postalCode, city: invoice.city, country: invoice.country }
      : null,
  });
  const invoiceBuyer = invoiceSection.want ? invoiceSection.buyer.fields : null;

  const { basePrice, totalPayable } = pricing;
  const paymentElementOptions: StripePaymentElementOptions = {
    layout: {
      type: 'tabs',
    },
    ...(paymentMethodOrder && paymentMethodOrder.length > 0
      ? { paymentMethodOrder: paymentMethodOrder.filter(m => m !== 'link') }
      : { paymentMethodOrder: ['card'] }),
    wallets: paymentElementWallets(expressCheckoutConfig),
    fields: {
      billingDetails: {
        email: 'never',
        name: 'never',
        // Stripe enforces paired address collection — all or nothing.
        address: {
          line1: 'never',
          line2: 'never',
          city: 'never',
          state: 'never',
          country: 'never',
          postalCode: 'never',
        },
      },
    },
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current || sessionExpired || quantityInvalid || !profileForm.validate()) return;

    const checkout = stripeCheckout.current;
    if (!checkout || !paymentElementReady) return;

    const finalEmail = linkEmail || email;
    if (!finalEmail) {
      refuse(t('emailRequired', { defaultValue: 'Email is required' }));
      return;
    }

    if (emailMismatch && !emailConfirmed) {
      refuse(t('confirmEmailRequired', { defaultValue: 'Please confirm the product assignment to your account' }));
      return;
    }

    if (!profile && invoice.fullName.trim().length > BUYER_FULL_NAME_MAX_LENGTH) {
      refuse();
      return;
    }

    if (!profile && (!invoice.fullName || invoice.fullName.trim().length === 0)) {
      refuse(t('nameRequired', { defaultValue: 'Name is required' }));
      return;
    }

    if (showTos && !termsAccepted) {
      refuse(t('termsRequired', { defaultValue: 'Please accept Terms and Conditions' }));
      return;
    }

    if (consent && !consent.complete) {
      consent.flag();
      return;
    }

    if (!profile && !invoiceSection.validate()) {
      refuse(t('invoiceSection.fixFields'));
      return;
    }

    if (customFieldDefs.length > 0) {
      const fieldCheck = validateCustomFieldValues(customFieldDefs, customFieldValues, { requireAll: true });
      if (!fieldCheck.ok) {
        onCustomFieldErrorsChange?.(fieldCheck.errors);
        refuse(t('customFieldsInvalid'));
        return;
      }
    }

    submitting.current = true;
    setIsProcessing(true);
    setErrorMessage('');
    setEmailError('');

    try {
      if (clientSecret) {
        const updateResponse = await fetch('/api/update-payment-metadata', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientSecret,
            bindingToken,
            // The built-in decision travels in the cookie. Some external banners only expose a browser API.
            consent: isExternalConsentMode() ? await settleConsentLevel() : undefined,
            productId: product.id,
            email: finalEmail,
            locale,
            moduleValues: profile ? profileForm.values : undefined,
            fullName: invoice.fullName,
            showSupporterName: isTipJar ? showSupporterName : undefined,
            termsAccepted: showTos ? termsAccepted : undefined,
            deliveryConsent: consent?.accepted,
            // A profile sends its company in moduleValues; every other checkout sends the invoice section.
            ...(profile ? {} : { invoice: invoiceSection.toSubmit(), country: invoice.country || 'PL' }),
            customFieldValues:
              customFieldDefs.length > 0 ? customFieldValues : undefined,
          }),
        });

        if (!updateResponse.ok) {
          // Any failure stops the payment: the details must be stored before confirming.
          const errorBody = await updateResponse.json().catch(() => ({}));
          if (updateResponse.status === 422 && Array.isArray(errorBody.errors)) {
            if (profile) setModuleErrors(errorBody.errors);
            else invoiceSection.applyServerErrors(errorBody.errors);
            refuse(t(profile ? 'profile.fixFields' : 'invoiceSection.fixFields'));
            setIsProcessing(false);
            return;
          }
          if (errorBody?.error === 'Invalid custom field values' && errorBody.details) {
            onCustomFieldErrorsChange?.(errorBody.details);
            refuse(t('customFieldsInvalid'));
            setIsProcessing(false);
            return;
          }
          if (errorBody?.code === DELIVERY_CONSENT_CODE) {
            consent?.refuse(errorBody.deliveryConsent);
            setIsProcessing(false);
            return;
          }
          // The server that saves the order details decides whether the address is accepted.
          if (errorBody?.code === 'invalid_email') {
            const detail = errorBody.detail;
            if (detail === 'EMAIL_TOO_LONG' || detail === 'INVALID_EMAIL_FORMAT') {
              setEmailError(t(detail === 'EMAIL_TOO_LONG' ? 'emailTooLong' : 'emailInvalidFormat'));
              document.getElementById('checkoutEmail')?.focus();
            } else {
              setErrorMessage(errorBody.error || t('detailsNotSaved'));
            }
            setIsProcessing(false);
            return;
          }
          if (errorBody?.code === 'trial_used' && onTrialUsed) {
            setIsProcessing(false);
            onTrialUsed(finalEmail);
            return;
          }
          if (errorBody?.code === 'checkout_session_expired') {
            setSessionExpired(true);
            setIsProcessing(false);
            return;
          }
          if (updateResponse.status === 409 && errorBody?.code === 'coupon_unavailable' && onCouponUnavailable) {
            // The checkout re-prices without the code; the buyer confirms the new total.
            setIsProcessing(false);
            onCouponUnavailable();
            return;
          }
          if (errorBody?.code === SALE_UNITS_CODE && onSaleUnits) {
            setIsProcessing(false);
            onSaleUnits((errorBody as unknown as { left: number }).left);
            return;
          }
          console.error('[CustomPaymentForm] Failed to update payment metadata');
          setErrorMessage(t(errorBody?.code === 'quantity_snapshot_mismatch' ? 'cartChanged' : updateResponse.status === 429 ? 'tooManyAttempts' : 'detailsNotSaved'));
          setIsProcessing(false);
          return;
        }
      }

      // Stripe rejects updateEmail when session already has customer_email.
      const currentSessionEmail = (checkout as unknown as { email?: string | null }).email ?? null;
      if (currentSessionEmail !== finalEmail) {
        const emailUpdate = await checkout.updateEmail(finalEmail);
        if (emailUpdate.type === 'error') {
          setErrorMessage(emailUpdate.error.message || t('emailRequired', { defaultValue: 'Email is required' }));
          setIsProcessing(false);
          return;
        }
      }

      // Track add_payment_info
      const items = [{
        item_id: product.id,
        item_name: product.canonical_name ?? product.name,
        price: basePrice,
        quantity: 1,
      }];
      for (const bump of bumpProducts.filter(bp => selectedBumpIds.has(bp.bump_product_id))) {
        items.push({
          item_id: bump.bump_product_id,
          item_name: bump.bump_product_name || t('additionalProduct'),
          price: bump.bump_price,
          quantity: 1,
        });
      }
      await track('add_payment_info', {
        value: totalPayable,
        currency: product.currency,
        items,
        userEmail: finalEmail,
      });

      // All PaymentElement billing fields are 'never' (paired group), so we
      // must push them via updateBillingAddress. Optional invoice fields fall
      // back to null — Stripe accepts nullable address members.
      // Both checkouts keep the company in the same invoice section state.
      const profileCompany = profile && profileForm.buyerType === 'organization' ? profileForm.invoiceSection.buyer.fields : null;
      const company = invoiceBuyer ?? profileCompany;
      const billingAddressUpdate = await checkout.updateBillingAddress({
        name: profile
          ? (profileCompany ? profileCompany.companyName : `${profileForm.person.first_name} ${profileForm.person.last_name}`)
          : invoice.fullName,
        address: {
          country: company?.country || invoice.country || 'PL',
          line1: (company ? company.address : invoice.address) || null,
          line2: null,
          city: (company ? company.city : invoice.city) || null,
          state: null,
          postal_code: (company ? company.postalCode : invoice.postalCode) || null,
        },
      });
      if (billingAddressUpdate.type === 'error') {
        setErrorMessage(billingAddressUpdate.error.message || t('paymentFailed'));
        setIsProcessing(false);
        return;
      }

      if (currentCart.current.quantityInvalid || currentCart.current.cartSignature !== cartSignature) {
        setErrorMessage(t('cartChanged'));
        setIsProcessing(false);
        return;
      }
      onConfirmationChange?.(true);
      const result = await checkout.confirm();

      if (result.type === 'error') {
        onConfirmationChange?.(false);
        setErrorMessage(result.error.message || t('paymentFailed'));
        setIsProcessing(false);
      }
    } catch (err) {
      onConfirmationChange?.(false);
      setErrorMessage(err instanceof Error ? err.message : t('unexpectedError'));
      setIsProcessing(false);
    } finally {
      submitting.current = false;
    }
  };

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-6">
      {sessionExpired && <div role="alert" className="space-y-3">
        <p>{t('sessionExpired')}</p>
        <button type="button" className="rounded-full bg-sf-accent-bg px-6 py-3 text-white" onClick={onSessionExpired}>{t('restartCheckout')}</button>
      </div>}
      {!sessionExpired && <>
        <DemoCheckoutNotice />

        {/* Email */}
        <div data-test-email={linkEmail || email || ''}>
          {accountEmail && onChangeAccount && (
            <div className="flex justify-end mb-1">
              <button
                type="button"
                onClick={onChangeAccount}
                className="text-sf-accent hover:text-sf-accent-hover text-xs underline transition-colors"
              >
                {t('changeAccount')}
              </button>
            </div>
          )}
          {profile && accountEmail ? <div id="buyer.email" tabIndex={-1} className="text-sm text-sf-body">Email: <span className="font-medium">{accountEmail}</span></div> : <>
          <label htmlFor="checkoutEmail" className="block text-sm font-medium text-sf-body mb-2">
            Email
          </label>
          <input
            type="email"
            id="checkoutEmail"
            aria-invalid={!!emailError || moduleErrors.some(error => error.field === 'buyer.email')}
            aria-describedby={emailError ? 'checkout-email-error' : moduleErrors.some(error => error.field === 'buyer.email') ? 'buyer.email-error' : undefined}
            value={linkEmail}
            onChange={(e) => { setEmailError(''); setLinkEmail(e.target.value); onEmailChange(e.target.value); }}
            onBlur={(e) => onEmailCommit?.(e.target.value)}
            placeholder="you@example.com"
            required
            className={`w-full px-3 py-2.5 bg-sf-input border ${emailError || moduleErrors.some(error => error.field === 'buyer.email') ? 'border-sf-danger' : 'border-sf-border'} rounded-lg text-sf-heading placeholder-sf-muted focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent`}
          />
          </>}
        </div>

        {emailError && <p id="checkout-email-error" role="alert" className="text-sm text-sf-danger">{emailError}</p>}
        {moduleErrors.filter(error => error.field === 'buyer.email').map(error => <p id="buyer.email-error" key={error.field} role="alert" className="text-sm text-sf-danger">{t('profile.errors.invalid')}</p>)}

        {/* Email mismatch warning */}
        {emailMismatch && (
          <div className="p-3 bg-sf-warning-soft border border-sf-warning/20 rounded-lg">
            <div className="flex items-start gap-2">
              <svg className="w-4 h-4 text-sf-warning flex-shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
              </svg>
              <p className="text-xs text-sf-warning">
                {t('emailMismatchWarning', {
                  accountEmail,
                  purchaseEmail: linkEmail,
                  defaultValue: `You are purchasing with ${linkEmail}, but you are logged in as ${accountEmail}. The product will be linked to your account.`,
                })}
              </p>
            </div>
          </div>
        )}

        {/* Full Name */}
        {!profile && <div>
          <label htmlFor="fullName" className="block text-sm font-medium text-sf-body mb-2">
            {t('fullName', { defaultValue: 'Imię i nazwisko' })}
          </label>
          <input
            type="text"
            id="fullName"
            aria-invalid={invoice.fullName.trim().length > BUYER_FULL_NAME_MAX_LENGTH || (!invoice.fullName.trim() && errorMessage === t('nameRequired'))}
            aria-describedby={invoice.fullName.trim().length > BUYER_FULL_NAME_MAX_LENGTH ? 'fullName-error' : !invoice.fullName.trim() && errorMessage === t('nameRequired') ? 'checkout-payment-error' : undefined}
            value={invoice.fullName}
            onChange={(e) => invoice.setFullName(e.target.value)}
            placeholder={t('fullNamePlaceholder')}
            required
            disabled={invoice.isLoadingProfile}
            className="w-full px-3 py-2.5 bg-sf-input border border-sf-border rounded-lg text-sf-heading placeholder-sf-muted focus:outline-none focus:ring-2 focus:ring-sf-accent focus:border-transparent disabled:opacity-60 disabled:cursor-not-allowed"
          />
          {invoice.fullName.trim().length > BUYER_FULL_NAME_MAX_LENGTH && <p id="fullName-error" role="alert" className="mt-1 text-sm text-sf-danger">{t('profile.errors.tooLong', { max: BUYER_FULL_NAME_MAX_LENGTH })}</p>}
        </div>}
        {profile && !profileHandled && <CheckoutProfileFields profile={profile} state={profileForm} errors={moduleErrors} disabled={isProcessing} />}

        {isTipJar && (
          <label className="flex items-start cursor-pointer">
            <input
              type="checkbox"
              checked={showSupporterName}
              onChange={(e) => setShowSupporterName(e.target.checked)}
              className="mt-0.5 w-4 h-4 text-sf-accent bg-sf-input border border-sf-border rounded focus:ring-2 focus:ring-sf-accent/50"
            />
            <span className="ml-3 text-sm text-sf-body">{t('showSupporterName')}</span>
          </label>
        )}

        {/* Terms & Conditions — guests only, and only when collect_terms_of_service is ON */}
        {showTos && (
          <div className="py-1">
            <label className="flex items-start cursor-pointer group">
              <input
                type="checkbox"
                checked={termsAccepted}
                onChange={(e) => { setTermsAccepted(e.target.checked); if (errorMessage === t('termsRequired')) setErrorMessage(''); }}
                onInvalid={() => setErrorMessage(t('termsRequired'))}
                aria-invalid={!termsAccepted && errorMessage === t('termsRequired')}
                aria-describedby={!termsAccepted && errorMessage === t('termsRequired') ? 'checkout-payment-error' : undefined}
                className="mt-0.5 w-4 h-4 text-sf-accent bg-sf-input border border-sf-border rounded focus:ring-2 focus:ring-sf-accent/50 focus:border-sf-accent/50 transition-colors"
                required
              />
              <span className="ml-3 text-sm text-sf-body">
                {t('iAgree', { defaultValue: 'I agree to the' })}{' '}
                <a href="/terms" target="_blank" className="text-sf-accent hover:text-sf-accent-hover underline transition-colors">
                  {t('termsOfService', { defaultValue: 'Terms of Service' })}
                </a>
                {' '}{t('and', { defaultValue: 'and' })}{' '}
                <a href="/privacy" target="_blank" className="text-sf-accent hover:text-sf-accent-hover underline transition-colors">
                  {t('privacyPolicy', { defaultValue: 'Privacy Policy' })}
                </a>
                <span className="text-sf-danger ml-1">*</span>
              </span>
            </label>
          </div>
        )}
        {consent && <DeliveryConsentFields consent={consent} />}
      </>}

      {/* Payment Element: stays mounted after expiry, so a cart change can still open a new session */}
      <div hidden={sessionExpired} className="relative min-h-48" aria-busy={paymentLoading}>
        {paymentLoading && <div className="absolute inset-0 z-10 bg-sf-raised"><PaymentFormSkeleton /></div>}
        <div inert={paymentInputPending}>{renderInSession(<StripeFields options={paymentElementOptions} onStateChange={handleStripeState} onRegisterServerUpdate={onRegisterServerUpdate} />)}</div>
      </div>

      {!sessionExpired && <>
        {/* Error Message */}
        {(shownError || stripeState === 'error') && (
          <div id="checkout-payment-error" role="alert" tabIndex={-1} className="p-4 bg-sf-danger-soft border border-sf-danger/20 rounded-lg">
            <p className="text-sf-danger text-sm">{stripeState === 'error' ? t('paymentLoadError') : shownError}</p>
          </div>
        )}

        {/* Invoice section (NIP / EU VAT / manual company data, optional recipient). Without a company
            invoice the buyer's country is asked only in Stripe Tax mode (it drives the jurisdiction). */}
        {!profile && (
          <InvoiceSection
            section={invoiceSection}
            disabled={isProcessing}
            personCountry={taxMode === 'stripe_tax' ? { value: invoice.country || 'PL', onChange: invoice.setCountry } : null}
          />
        )}

        {/* Product-defined custom checkout fields (e.g. message, domain). */}
        {customFieldDefs.length > 0 && onCustomFieldValuesChange && (
          <CustomCheckoutFieldsForm
            fields={customFieldDefs}
            values={customFieldValues}
            onChange={next => {
              onCustomFieldValuesChange(next);
              if (customFieldErrors && Object.keys(customFieldErrors).length > 0) onCustomFieldErrorsChange?.({});
            }}
            errors={customFieldErrors}
            disabled={isProcessing}
          />
        )}

        {/* Confirm Email — when logged-in user uses different email */}
        {emailMismatch && (
          <div className="py-1">
            <label className="flex items-start cursor-pointer group">
              <input
                type="checkbox"
                checked={emailConfirmed}
                onChange={(e) => setEmailConfirmed(e.target.checked)}
                className="mt-0.5 w-4 h-4 text-sf-accent bg-sf-input border border-sf-border rounded focus:ring-2 focus:ring-sf-accent/50 focus:border-sf-accent/50 transition-colors"
              />
              <span className="ml-3 text-sm text-sf-body">
                {t('confirmEmailLabel', { accountEmail, purchaseEmail: linkEmail, defaultValue: `I confirm the product will be linked to my account (${accountEmail}). Receipt will be sent to ${linkEmail}.` })}
              </span>
            </label>
          </div>
        )}

        {/* Submit Button */}
        {!trialDays && getTrialDays(product) && (
          <p role="status" className="my-3 text-sm font-semibold text-sf-body">{t('trial.payToday', { amount: formatPrice(totalPayable, product.currency, locale) })}</p>
        )}
        {trialDays && <TrialTerms days={trialDays} amount={totalPayable} currency={product.currency} intervalLabel={intervalLabel} />}
        <button
          type="submit"
          disabled={quantityInvalid || stripeState !== 'success' || !paymentElementReady || isProcessing || !!customAmountError || (emailMismatch && !emailConfirmed)}
          // Session readiness can precede the Element's interactive DOM. Keep
          // initialization distinct from processing and validation restrictions.
          {...(stripeState !== 'success' || !paymentElementReady || cartUpdating ? { 'data-checkout-pending': true } : {})}
          className={`w-full px-6 py-4 text-white font-bold rounded-full shadow-[var(--sf-shadow-accent)] transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] ${
            customAmountError
              ? 'bg-sf-muted/30 cursor-not-allowed'
              : 'bg-sf-accent-bg hover:bg-sf-accent-hover'
          }`}
        >
          {isProcessing ? (
            <span className="flex items-center justify-center">
              <svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-white" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
              {t('processing', { defaultValue: 'Processing...' })}
            </span>
          ) : customAmountError ? (
            t('fixAmountFirst', { defaultValue: 'Fix the amount above to continue' })
          ) : trialDays ? t('trial.start', { days: trialDays }) : isSubscription && intervalLabel ? (
            t('subscribeButton', {
              amount: `${formatPrice(totalPayable, product.currency, locale)} / ${intervalLabel}`,
              defaultValue: `Subskrybuj ${formatPrice(totalPayable, product.currency, locale)} / ${intervalLabel}`,
            })
          ) : (
            t('payButton', {
              amount: formatPrice(totalPayable, product.currency, locale),
              defaultValue: `Zapłać ${formatPrice(totalPayable, product.currency, locale)}`,
            })
          )}
        </button>

        {cartUpdating && <p role="status" className="text-sm text-sf-muted">{t('updatingCart')}</p>}
        {stripeState === 'loading' && !paymentInputPending && <p role="status" className="text-sm text-sf-muted">{t('loadingPaymentMethods')}</p>}

        <p className="text-xs text-sf-muted text-center">{t('securePayment')}</p>
      </>}
    </form>
  );
}
