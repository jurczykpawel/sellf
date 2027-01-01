'use client';

import { useDeliveryConsent } from '@/components/checkout/DeliveryConsent';
import { validateCheckoutModules } from '@/lib/checkout-modules/validate';

import { useSearchParams } from 'next/navigation';
import OtoDeclineButton from '@/components/checkout-templates/OtoDeclineButton';
import { useOfferPrefill } from '@/components/checkout-templates/OfferPrefill';
import { useCallback, useMemo, useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslations, useLocale } from 'next-intl';
import { CheckoutElementsProvider } from '@stripe/react-stripe-js/checkout';
import EventSessions from '@/components/checkout/EventSessions';
import { selectEventSession } from '@/lib/events/presentation';
import { storedCheckoutProfileSchema } from '@/lib/checkout-modules/profile';
import BankTransferForm from '@/components/checkout/BankTransferForm';
import { getTransferAvailability } from '@/lib/orders/transfer-public';
import { availableTransferMethod, canUseBankTransfer, productAllowsTransfer, transferBlockedBySession, transferFitsSession } from '@/lib/orders/bank-transfer-config';
import { usePaymentDetails } from '@/hooks/usePaymentDetails';
import { useInvoiceData } from '@/hooks/useInvoiceData';
import { parseQuantityInput } from '@/lib/checkout-modules/quantity';
import CheckoutProfileFields, { CheckoutQuantityField, useCheckoutProfileValues } from '@/components/checkout/CheckoutProfileFields';
import { formatPrice, STRIPE_MAX_AMOUNT } from '@/lib/constants';
import { parseCustomAmountInput, getPayablePricePresets } from '@/lib/payment/custom-amount';
import { isValidEmailFormat } from '@/lib/validations/email-format';
import { forgetCheckoutEmail, readRememberedCheckoutEmail, rememberCheckoutEmail } from '@/lib/checkout/remembered-email';
import { minimumChargeAmount } from '@/lib/currency/minor-units';
import { signOutAndRedirectToCheckout } from '@/lib/actions/checkout';
import { validateCustomFieldValues } from '@/lib/validations/custom-checkout-fields';
import { getEffectiveUnitPrice } from '@/lib/services/omnibus';
import { SALE_UNITS_CODE } from '@/lib/checkout/sale-units';
import { formatBillingIntervalLabel, getVatDisplay } from '@/lib/product-pricing-display';
import { createCheckoutSessionQueue } from '@/lib/checkout/session-queue';
import type { RenewalQuote } from '@/lib/access/expired';
import type { RenewalRefusal } from '@/lib/orders/renewal-checkout';
import { renewalSessionKey, closeRememberedCheckoutSession, forgetCheckoutSession, forgetFinishedSession, ownCheckoutSession, readManagedSession, readRememberedCheckoutSession, rememberCheckoutSession } from '@/lib/checkout/remembered-session';
import { getStripeClient } from '@/lib/stripe/client';
import { TWO_COLUMN_ROW_CLASSNAME, PANEL_END_CLASSNAME } from '@/lib/two-column-layout';
import { useAuth } from '@/contexts/AuthContext';
import { useConfig } from '@/components/providers/config-provider';
import { useTheme } from '@/components/providers/theme-provider';
import { useOrderBumps } from '@/hooks/useOrderBumps';
import { useTracking } from '@/hooks/useTracking';
import { useCoupon } from '@/hooks/useCoupon';
import { useReloadAfterSignOut } from '@/hooks/useReloadAfterSignOut';
import { getTrialDays } from '@/lib/checkout/trial-display';
import { useOto } from '@/hooks/useOto';
import { useFreeAccess } from '@/hooks/useFreeAccess';
import { useCheckoutRedirect } from '@/hooks/useCheckoutRedirect';
import { calculatePricing } from '@/hooks/usePricing';
import { useCartTracking } from '@/hooks/useCartTracking';
import { useBuyerCurrency } from '@/hooks/useBuyerCurrency';
import { buyerBumps, buyerCoupon, buyerPrice, buyerProduct } from '@/lib/fx/buyer';
import { fromMinorUnits, toMinorUnits } from '@/lib/currency/minor-units';
import PaymentFormSkeleton from '@/components/checkout/PaymentFormSkeleton';
import OrderSummary from '@/components/checkout/OrderSummary';
import CustomCheckoutFieldsForm from '@/components/checkout/CustomCheckoutFieldsForm';
import OtoCountdownBanner from '@/components/storefront/OtoCountdownBanner';
import { CHECKOUT_EXPIRED, CHECKOUT_UPDATE_IN_PROGRESS, getCheckoutRequestError } from '@/lib/checkout/request-error';
import { getEventSeatsLeft } from '@/lib/checkout/event-seats';
import { readBrowserAttribution } from '@/lib/attribution/browser';
import type { StripeCheckoutElementsSdkOptions } from '@stripe/stripe-js';
import type { Product } from '@/types';
import type { ExpressCheckoutConfig } from '@/types/payment-config';
import type { TaxMode } from '@/lib/actions/shop-config';
import type { CustomFieldDefinition, CustomFieldValues } from '@/lib/validations/custom-checkout-fields';
import type { EventSession } from '@/lib/events/presentation';
import type { CheckoutAmounts } from '@/lib/orders/checkout-order';
import type { CheckoutSessionIdentity } from '@/lib/checkout/session-queue';
import type { BundleContents } from './BundleContentsPreview';
import type { PaymentAttempt } from './PaymentCheck';
import PaymentCheck, { closeAttempt, needsPaymentCheck } from './PaymentCheck';
import ProductShowcase from './ProductShowcase';
import type { TaxQuote } from './CustomPaymentForm';
import CustomPaymentForm, { RestartCheckoutButton } from './CustomPaymentForm';
import FunnelTestBanner from './FunnelTestBanner';
import AccessGrantedCard from './AccessGrantedCard';
import OrderBumpList from './OrderBumpList';
import CouponField from './CouponField';
import PwywSection from './PwywSection';
import ManagedCheckout, { type ManagedRefusal } from './ManagedCheckout';
import { shouldShowTosCheckbox } from '@/lib/checkout/tos-display';
import { CurrencyHint, CurrencySelect, CurrencySummary, TransferNotice } from './BuyerCurrencyControls';

interface CheckoutSessionResponse extends CheckoutSessionIdentity, Partial<CheckoutAmounts> {
  freeAccess?: boolean;
  /** Add-ons the server priced without their ended special price. */
  endedBumpOffers?: string[];
  expiresInSeconds?: number;
  receivedAt?: number;
  /** Subscriptions: the trial this buyer gets, null when the first payment is due today. */
  trialDays?: number | null;
}

interface PaidProductFormProps {
  renewal?: RenewalQuote;
  onRenewalRefused?: (refusal: RenewalRefusal) => void;
  product: Product;
  paymentMethodOrder?: string[];
  expressCheckoutConfig?: ExpressCheckoutConfig;
  taxMode?: TaxMode;
  collectInvoiceRecipient?: boolean;
  collectTermsOfService: boolean;
  bundleContents?: BundleContents;
  /**
   * `standalone` (default): full page shell + ProductShowcase + form.
   * `embedded`: form column only (host template provides product info / chrome).
   */
  layoutMode?: 'standalone' | 'embedded';
  /** The shop converts prices and this product may be sold in the buyer currency. */
  buyerCurrency?: boolean;
}

/** Refusals after which the page returns to the product currency; `true` withdraws every other currency. */
const CURRENCY_REFUSALS: Record<string, boolean> = { CURRENCY_UNAVAILABLE: false, AMOUNT_BELOW_MINIMUM: false, PRODUCT_CURRENCY_REQUIRED: true };

const noopSubscribe = () => () => {};
/** How long the browser waits for a checkout session to be created, updated or expired. */
const SESSION_REQUEST_TIMEOUT_MS = 15_000;

export default function PaidProductForm({ renewal, onRenewalRefused, product: baseProduct, paymentMethodOrder, expressCheckoutConfig, taxMode, collectInvoiceRecipient = false, collectTermsOfService, bundleContents, layoutMode = 'standalone', buyerCurrency = false }: PaidProductFormProps) {
  const renewalText = useTranslations('accessRenewal');
  const sessionKey = renewal ? renewalSessionKey(baseProduct.slug) : baseProduct.slug;
  const buyer = useBuyerCurrency(baseProduct, buyerCurrency);
  const { base: quoteBase, currency: quoteCurrency, rate: quoteRate, rounding: quoteRounding } = buyer.quote ?? {};
  const quote = useMemo(() => quoteBase && quoteCurrency && quoteRate
    ? { base: quoteBase, currency: quoteCurrency, rate: quoteRate, rounding: quoteRounding === true } : null,
  [quoteBase, quoteCurrency, quoteRate, quoteRounding]);
  // Everything below shows, tracks and sends this product; bank transfer is the one method kept in the product currency.
  const product = useMemo(() => buyerProduct(baseProduct, quote), [baseProduct, quote]);
  const t = useTranslations('checkout');
  const locale = useLocale();
  const parsedProfile = storedCheckoutProfileSchema.safeParse(product.checkout_profile);
  const quantityConfig = parsedProfile.success ? parsedProfile.data.modules.find(module => module.id === 'quantity') : undefined;
  // Managed Payments: Stripe collects the invoice data and takes the payment on its own embedded page.
  const managed = product.sales_mode === 'managed';
  const managedPaying = managed && !!buyer.order;
  const [quantity, setQuantity] = useState(quantityConfig?.min ?? 1);
  const [quantityInput, setQuantityInput] = useState(String(quantity));
  const changeQuantity = (value: string) => {
    setQuantityInput(value);
    const parsed = quantityConfig ? parseQuantityInput(value, quantityConfig) : null;
    if (parsed !== null) setQuantity(parsed);
  };
  const isSubscription = product.product_type === 'subscription';
  // The server decides the trial for this buyer; before its first answer the product's setting is shown.
  const [sessionTrialDays, setSessionTrialDays] = useState<number | null | undefined>(undefined);
  const trialDays = sessionTrialDays === undefined ? getTrialDays(product) : sessionTrialDays;
  // PWYW subscriptions allow buyers to choose their recurring amount. The
  // existing PwywSection works regardless of one-shot vs recurring — only
  // copy needs to switch to "Monthly amount" via the section's own i18n.
  const isPwywSubscription = isSubscription && product.allow_custom_price === true;
  const { user, isAdmin, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  // A transfer belongs to one uninterrupted visit by this buyer, even if they later switch back.
  const buyerVisit = useMemo(() => ({ userId }), [userId]);
  const currentBuyer = useRef(buyerVisit);
  useLayoutEffect(() => { currentBuyer.current = buyerVisit; }, [buyerVisit]);
  const params = useSearchParams();
  const searchParams = useMemo(() => renewal ? new URLSearchParams() : params, [params, renewal]);
  const eventText = useTranslations('events');
  const [eventSessions, setEventSessions] = useState<EventSession[]>([]);
  const [eventSessionId, setEventSessionId] = useState<string | null>(null);
  const [eventLoadError, setEventLoadError] = useState(false);
  const requestedSession = searchParams.get('session');
  const refreshEvents = useCallback(async () => {
    if (!product.event_mode) return;
    try {
      const response = await fetch(`/api/public/products/${encodeURIComponent(product.slug)}/availability`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Unavailable');
      const data = await response.json() as { sessions: EventSession[] };
      setEventSessions(data.sessions);
      setEventSessionId(current => selectEventSession(data.sessions, current ?? requestedSession));
      setEventLoadError(false);
    } catch { setEventLoadError(true); }
  }, [product.event_mode, product.slug, requestedSession]);
  // Signing in also shows the seat this account already holds.
  useEffect(() => { void refreshEvents(); }, [refreshEvents, userId]);
  const eventSession = eventSessions.find(s => s.id === eventSessionId);
  const seatsLeft = getEventSeatsLeft(eventSession);
  const effectiveQuantityConfig = quantityConfig && seatsLeft !== null
    ? { ...quantityConfig, max: Math.max(quantityConfig.min, Math.min(quantityConfig.max, seatsLeft)) } : quantityConfig;
  const quantityInvalid = (!!effectiveQuantityConfig && parseQuantityInput(quantityInput, effectiveQuantityConfig) === null)
    || (seatsLeft !== null && quantity > seatsLeft);
  const eventReady = !product.event_mode || (!eventLoadError && !!eventSession?.currentTier && !eventSession.soldOut);
  const config = useConfig();
  const { resolvedTheme: currentTheme } = useTheme();
  const { track } = useTracking();
  const trackingFired = useRef(false);
  const checkoutTrackingFired = useRef(false);
  const confirmationPending = useRef(false);
  const departed = useRef(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  // Keep the provider key and appearance stable until Stripe releases the payment fields.
  const [resolvedTheme, setStripeTheme] = useState(currentTheme);
  if (!paymentProcessing && resolvedTheme !== currentTheme) setStripeTheme(currentTheme);
  useReloadAfterSignOut(() => paymentProcessing || managedPaying);
  const [checkoutVisit, setCheckoutVisit] = useState(0);
  // Payment method controls become active after hydration.
  const interactive = useSyncExternalStore(noopSubscribe, () => true, () => false);
  // The typed address, for handleConfirmationChange (declared before the e-mail state below).
  const typedEmail = useRef<string | undefined>(undefined);
  // Payment confirmation starts: whatever page the buyer returns to (status, one-time offer, thank-you), the tab
  // keeps no copy of the address. A refused or failed confirmation puts it back.
  const [paymentMessage, setPaymentMessage] = useState<string>();
  const statusText = useTranslations('paymentStatus');
  const handleConfirmationChange = useCallback((pending: boolean) => {
    confirmationPending.current = pending;
    if (pending) {
      setPaymentMessage(undefined);
      forgetCheckoutEmail(product.slug);
    } else rememberCheckoutEmail(product.slug, typedEmail.current);
  }, [product.slug]);

  // Funnel test mode: admin-only visual preview (no Stripe, no backend calls)
  const isFunnelTest = searchParams.get('funnel_test') === '1' && isAdmin;
  const explicitRepurchase = searchParams.get('repurchase') === '1';

  const [error, setError] = useState<string | null>(null);
  const [eventNotice, setEventNotice] = useState<{ key: string; message: string } | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const serverUpdate = useRef<((update: () => Promise<unknown>) => Promise<void>) | null>(null);
  const [serverUpdateSession, setServerUpdateSession] = useState<string | null>(null);
  const registerServerUpdate = useCallback((runner: typeof serverUpdate.current) => {
    serverUpdate.current = runner;
    setServerUpdateSession(runner ? clientSecret : null);
  }, [clientSecret]);
  const [sessionDeadline, setSessionDeadline] = useState<number | undefined>(undefined);
  const [bindingToken, setBindingToken] = useState<string | null>(null);
  const [checkoutSessionId, setCheckoutSessionId] = useState<string | null>(null);
  const [lastCheckoutSessionSignature, setLastCheckoutSessionSignature] = useState<string | null>(null);
  const clearPaymentSession = useCallback(() => {
    setClientSecret(null);
    setBindingToken(null);
    setCheckoutSessionId(null);
    setSessionDeadline(undefined);
    setLastCheckoutSessionSignature(null);
  }, []);
  const [paymentCheck, setPaymentCheck] = useState<PaymentAttempt | null>(null);
  const [sessionQueuePending, setSessionQueuePending] = useState(false);
  const [sessionQueue] = useState(() => createCheckoutSessionQueue<CheckoutSessionResponse>(async (identity, cartChanged) => {
    if (!identity.clientSecret?.startsWith('cs_') || (identity.userId && identity.userId !== currentBuyer.current.userId)) return;
    if (!managed) closeRememberedCheckoutSession(sessionKey, identity.clientSecret);
    try {
      const response = await closeAttempt(product.id, identity, { cancelAction: cartChanged, keepalive: true });
      if (response.status === 403) {
        forgetFinishedSession(product.slug, identity.clientSecret.split('_secret_')[0]);
        return;
      }
      if (response.status === 409) {
        const { code } = await response.json();
        if (identity.userId && identity.userId !== currentBuyer.current.userId) return;
        if (needsPaymentCheck(code)) {
          setPaymentCheck({ ...identity, clientSecret: identity.clientSecret, code });
          return 'pending';
        }
      }
      if (!response.ok) throw new Error('Unable to expire checkout session');
    } catch (error) {
      if (!departed.current) setError(t('createSessionError'));
      throw error;
    }
  }, setSessionQueuePending));

  useEffect(() => {
    const handlePageHide = () => {
      departed.current = true;
      if (!confirmationPending.current) sessionQueue.update(null, 'leave');
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        departed.current = false;
        sessionQueue.update(null, 'leave');
        setCheckoutVisit(value => value + 1);
        confirmationPending.current = false;
        checkoutTrackingFired.current = false;
        clearPaymentSession();
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      if (!confirmationPending.current) sessionQueue.update(null, 'leave');
    };
  }, [sessionQueue, clearPaymentSession]);

  // Email state - from logged in user or from URL param (for OTO redirects)
  // After a purchase the offer receives the buyer from a cookie; older offer links carry it in the address.
  const offerBuyer = useOfferPrefill();
  const urlEmail = searchParams.get('email') || offerBuyer.email || null;
  const urlName = searchParams.get('name') ?? offerBuyer.name;
  const [email, setEmail] = useState<string | undefined>(user?.email || urlEmail || undefined);

  // Sync email with user when they log in. setState-during-render replaces the
  // previous useEffect+setState cascade.
  // https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
  const [trackedUserEmail, setTrackedUserEmail] = useState(user?.email);
  if (user?.email !== trackedUserEmail) {
    setTrackedUserEmail(user?.email);
    if (user?.email) {
      setEmail(user.email);
    }
  }

  const [formEmail, setFormEmail] = useState<string | undefined>(undefined);
  // A refresh keeps what a guest typed: restore it once on mount, remember each valid address.
  useEffect(() => {
    if (user?.email || urlEmail) return;
    const remembered = readRememberedCheckoutEmail(product.slug);
    if (remembered) { setFormEmail(remembered); setEmail(remembered); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restore only once, when the page opens
  }, []);
  useEffect(() => {
    // Only what the guest typed or restored; an address that arrived in the URL is not copied.
    typedEmail.current = formEmail;
    if (!user?.email) rememberCheckoutEmail(product.slug, formEmail);
  }, [user?.email, product.slug, formEmail]);
  const invoice = useInvoiceData(user?.email, { initialFullName: urlName });
  const ownModules = parsedProfile.success && managed
    ? parsedProfile.data.modules.filter(module => module.id !== 'buyer' && module.id !== 'recipient') : null;
  const profile = !parsedProfile.success ? null : ownModules
    ? (ownModules.length ? { ...parsedProfile.data, modules: ownModules } : null) : parsedProfile.data;
  const details = usePaymentDetails(invoice, parsedProfile.success, collectInvoiceRecipient, isSubscription);
  const profileForm = useCheckoutProfileValues(profile, invoice, user?.email ?? formEmail ?? email ?? '', quantity);
  const bt = useTranslations('bankTransfer');
  const [transfer, setTransfer] = useState<Awaited<ReturnType<typeof getTransferAvailability>> | null>(null);
  const [method, setMethod] = useState<'online' | 'transfer' | null>(null);
  const profileHasTransfer = !renewal && !!profile?.modules.some(m => m.id === 'buyer' && !!m.bank_transfer_for?.length)
    && productAllowsTransfer(product);
  useEffect(() => {
    if (!profileHasTransfer) return;
    let active = true;
    getTransferAvailability().then(value => { if (active) setTransfer(value); })
      .catch(() => { if (active) setTransfer({ enabled: false, dueDays: 14, reservationHours: null, accessOnPlacement: false }); });
    return () => { active = false; };
  }, [profileHasTransfer]);
  const transferResolved = !profileHasTransfer || transfer !== null;
  const reservationHours = product.event_mode ? transfer?.reservationHours ?? null : null;
  // A transfer cannot hold an event seat past the session start (same rule as bank_transfer_order).
  const transferProfile = !!transfer?.enabled && !!profile && profileHasTransfer
    && transferFitsSession(product.event_mode ? eventSession?.startsAt : undefined, reservationHours);
  const transferPossible = transferProfile && canUseBankTransfer(true, profile, profileForm.buyerType);
  const transferAllowed = transferPossible && !quote && buyer.ready;
  const transferTooLate = transferBlockedBySession(!!transfer?.enabled && !!profile && profileHasTransfer && canUseBankTransfer(true, profile, profileForm.buyerType),
    product.event_mode ? eventSession?.startsAt : undefined, reservationHours);
  const activeMethod = transferResolved ? availableTransferMethod(method, transferProfile && !quote, profile, profileForm.buyerType) : null;
  if (transferResolved && method !== activeMethod) setMethod(activeMethod);

  // Custom price state (Pay What You Want)
  const getInitialAmount = () => {
    if (product.allow_custom_price) {
      const presets = getPayablePricePresets({ ...product, custom_price_presets: [product.price, ...(product.custom_price_presets ?? [])] });
      const firstValidPreset = presets.find(p => p > 0);
      if (firstValidPreset) return firstValidPreset;
      return product.custom_price_min ?? minimumChargeAmount(product.currency);
    }
    return product.price;
  };
  const [customAmountInput, setCustomAmountInput] = useState<string>(() => {
    const amount = searchParams.get('amount');
    return product.allow_custom_price && amount !== null && parseCustomAmountInput(amount, product.currency) !== null
      ? amount : getInitialAmount().toString();
  });
  const [amountCurrency, setAmountCurrency] = useState(baseProduct.currency);
  // True while the page itself emptied the field: nothing to call invalid yet.
  const [awaitingAmount, setAwaitingAmount] = useState(false);
  if (buyer.ready && buyer.currency !== amountCurrency) {
    setAmountCurrency(buyer.currency);
    // The link carries an amount in the product currency. After a switch the buyer types the amount again.
    const linked = parseCustomAmountInput(searchParams.get('amount') ?? '', baseProduct.currency);
    // Rounding the conversion must not take a linked amount below the minimum it meets in the product currency.
    const floor = linked !== null && linked >= (baseProduct.custom_price_min ?? minimumChargeAmount(baseProduct.currency))
      ? product.custom_price_min ?? minimumChargeAmount(product.currency) : 0;
    setAwaitingAmount(buyer.changed);
    if (product.allow_custom_price) setCustomAmountInput(buyer.changed ? ''
      : String(linked !== null && quote ? Math.max(buyerPrice(linked, quote), floor) : getInitialAmount()));
  }
  useEffect(() => {
    if (!product.allow_custom_price || (quote && !buyer.changed)) return;
    const url = new URL(window.location.href);
    if (quote || parseCustomAmountInput(customAmountInput, product.currency) === null) url.searchParams.delete('amount');
    else url.searchParams.set('amount', customAmountInput);
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  }, [customAmountInput, product.allow_custom_price, product.currency, quote, buyer.changed]);
  const parsedAmount = parseCustomAmountInput(customAmountInput, product.currency);
  const customAmount = parsedAmount ?? 0;

  // Validate range separately from the raw input format.
  const checkCustomAmount = useCallback((amount: number): string | null => {
    if (!product.allow_custom_price) return null;
    const minPrice = product.custom_price_min ?? minimumChargeAmount(product.currency);
    if (amount < minPrice) {
      return t('customPrice.belowMinimum', { minimum: formatPrice(minPrice, product.currency, locale) });
    }
    if (amount > STRIPE_MAX_AMOUNT) {
      return t('customPrice.aboveMaximum', { maximum: formatPrice(STRIPE_MAX_AMOUNT, product.currency, locale) });
    }
    return null;
  }, [product, t, locale]);

  const customAmountError = !product.allow_custom_price ? null : parsedAmount === null
    ? t('customPrice.invalidAmount') : checkCustomAmount(customAmount);
  // Payment still waits on customAmountError; only the messages hold back.
  const amountUntouched = awaitingAmount && customAmountInput === '';

  // Compute isPwywFree once — shared with PwywSection
  const isPwywFree =
    product.allow_custom_price && !customAmountError &&
    customAmount === 0 &&
    (product.custom_price_min ?? minimumChargeAmount(product.currency)) === 0;

  // Order bumps
  // A hidden add-on is not shown, so its countdown does not start.
  const { orderBumps, endOffers } = useOrderBumps(product.id, !renewal && !isSubscription && searchParams.get('hide_bump') !== 'true');
  const [selectedBumpIds, setSelectedBumpIds] = useState<Set<string>>(new Set());

  // Custom checkout fields — admin defines, buyer fills. Values flow into the
  // pending payment_transactions row via the API POST below; per-field errors
  // round-trip back from server when validation fails (e.g. required missing).
  const customFieldDefs = useMemo<CustomFieldDefinition[]>(
    () => (Array.isArray(product.custom_checkout_fields) ? product.custom_checkout_fields : []),
    [product.custom_checkout_fields],
  );
  const [customFieldValues, setCustomFieldValues] = useState<CustomFieldValues>({});
  const [customFieldErrors, setCustomFieldErrors] = useState<Record<string, string>>({});

  const baseBumps = orderBumps.filter(
    ob => baseProduct.currency.toLowerCase() === ob.bump_currency.toLowerCase()
  );
  const deliveryConsent = useDeliveryConsent([product, ...baseBumps.filter(bump => selectedBumpIds.has(bump.bump_product_id))
    .map(bump => ({ ...bump, id: bump.bump_product_id, name: bump.bump_product_name }))]);
  const availableBumps = buyerBumps(baseBumps, quote);

  const toggleBump = (bumpProductId: string) => {
    setSelectedBumpIds(prev => {
      const next = new Set(prev);
      if (next.has(bumpProductId)) {
        next.delete(bumpProductId);
      } else {
        next.add(bumpProductId);
      }
      return next;
    });
  };

  const bumpSelected = selectedBumpIds.size > 0;

  // Coupon logic — URL coupon handling is absorbed inside the hook
  const latestCoupon = useCoupon({
    enabled: !renewal && !isSubscription,
    productId: product.id,
    authLoading,
    email: user?.email || email,
    signedIn: Boolean(user),
    isOtoMode: searchParams.get('oto') === '1',
    ownSession: () => ownCheckoutSession(sessionKey, userId),
  });
  // A coupon that arrives during a payment waits for its result: the cart being paid must not change.
  const [heldCoupon, setHeldCoupon] = useState(latestCoupon.appliedCoupon);
  if (!paymentProcessing && heldCoupon !== latestCoupon.appliedCoupon) setHeldCoupon(latestCoupon.appliedCoupon);
  const coupon = { ...latestCoupon, appliedCoupon: heldCoupon };

  // OTO logic — funnel test OTO slug fetch is absorbed inside the hook
  const oto = useOto({
    urlCoupon: searchParams.get('coupon'),
    urlEmail: user?.email || urlEmail || null,
    otoParam: searchParams.get('oto'),
    productId: product.id,
    isFunnelTest,
    onCouponReady: coupon.applyOtoCoupon,
  });

  // Checkout redirect
  const { hasAccess, grantAccess, countdown, handleRedirectToProduct } = useCheckoutRedirect({
    product,
    bumpSelected,
    isFunnelTest,
    funnelTestOtoSlug: oto.funnelTestOtoSlug,
    getFunnelTestOtoReady: oto.getFunnelTestOtoReady,
    getFunnelTestOtoSlug: oto.getFunnelTestOtoSlug,
  });

  const [saleLeft, setSaleLeft] = useState<number | null>(null);
  const [transferPrice, setTransferPrice] = useState<number | null>(null);
  const pricedProduct = activeMethod === 'transfer' && transferPrice != null ? { ...product, price: transferPrice, sale_price: null }
    : saleLeft === 0 ? { ...product, sale_price: null } : product;
  // The same product in its own currency, for what is counted from the price before conversion.
  const pricedBase = saleLeft === 0 ? { ...baseProduct, sale_price: null } : baseProduct;

  // Effective unit price: active sale price (Omnibus) when running, else regular
  // price. Single source shared with the server charge + DB validation so the
  // cart total, the "Pay" button and the actual charge can never diverge.
  const effectiveUnitPrice = isSubscription
    ? product.recurring_price ?? 0
    : product.event_mode ? eventSession?.currentTier?.price ?? 0 : getEffectiveUnitPrice(pricedProduct);

  const checkoutTaxMode = activeMethod === 'transfer' ? 'local' : taxMode;
  const appliedCoupon = coupon.appliedCoupon && quote
    ? buyerCoupon(coupon.appliedCoupon, quote, product.allow_custom_price ? undefined : {
        id: product.id, price: getEffectiveUnitPrice(pricedBase), quantity,
        bumps: baseBumps.filter(bump => selectedBumpIds.has(bump.bump_product_id)).map(bump => ({ id: bump.bump_product_id, price: bump.bump_price })),
      }) : coupon.appliedCoupon;
  const priceCart = (currency: string, unitPrice: number, bumps: typeof baseBumps, applied: typeof appliedCoupon) => calculatePricing({
    baseProductId: product.id,
    productPrice: unitPrice * quantity,
    quantity,
    productCurrency: currency,
    productVatRate: product.vat_rate ?? undefined,
    vatExempt: product.vat_exempt,
    taxMode: checkoutTaxMode,
    priceIncludesVat: product.price_includes_vat ?? undefined,
    customAmount: product.allow_custom_price ? customAmount : undefined,
    bumps: bumps.map(bump => ({
      id: bump.bump_product_id,
      price: bump.bump_price,
      selected: selectedBumpIds.has(bump.bump_product_id),
      vatRate: bump.vat_rate,
      priceIncludesVat: bump.price_includes_vat,
      vatExempt: bump.vat_exempt,
    })),
    coupon: applied,
  });
  const localPricing = priceCart(product.currency, effectiveUnitPrice, availableBumps, appliedCoupon);

  // Any coupon that reduces the whole selected checkout total to zero uses the
  // same grant flow as PWYW=0. If selected bumps remain payable, keep Stripe.
  const isFullDiscountCoupon = !!coupon.appliedCoupon && localPricing.isFreeWithCoupon;

  // An event order with nothing to pay registers the buyer, without Stripe (lib/services/free-event-order.ts).
  const isFreeEvent = !!product.event_mode && eventReady && !!eventSession?.currentTier && !coupon.isVerifyingCoupon
    && localPricing.totalPayable === 0;
  const isFreeAccess = isFreeEvent || (!product.event_mode && (isPwywFree || isFullDiscountCoupon));
  const eventEmailReady = !product.event_mode || isValidEmailFormat(email?.trim() ?? '');
  const commitEventEmail = () => { const value = (formEmail ?? email ?? '').trim(); if (isValidEmailFormat(value)) setEmail(value); };
  // Back to a payment, the address typed in the free section becomes the session's one.
  const [wasFree, setWasFree] = useState(isFreeAccess);
  if (wasFree !== isFreeAccess) { setWasFree(isFreeAccess); if (!isFreeAccess) commitEventEmail(); }
  // A guest who corrects the address the session was opened with (link or remembered) gets a session for the new one.
  const commitGuestEmail = (value: string) => { const next = value.trim(); if (!user?.email && email && next !== email && isValidEmailFormat(next)) setEmail(next); };
  const purchaseStarted = !managed && buyer.ready && transferResolved && activeMethod === 'online' && !isFreeAccess
    && eventReady && eventEmailReady && !hasAccess && !authLoading && !isFunnelTest && !coupon.isVerifyingCoupon;
  const stripePromise = config.stripePublishableKey && (managed || purchaseStarted || !!clientSecret) && !isFreeAccess
    ? getStripeClient(config.stripePublishableKey) : null;

  // The server refused the sale price: `saleLeft` units are free for this buyer.
  const saleSoldOut = saleLeft === 0;
  // A transfer refused with the regular price has no sale left to describe either.
  const transferSaleEnded = activeMethod === 'transfer' && transferPrice != null && transferPrice >= product.price;
  const saleTooMany = saleLeft !== null && saleLeft > 0 && quantity > saleLeft;
  // Another account in a mounted checkout: the previous buyer's card fields come off the page.
  const [account, setAccount] = useState(user?.id);
  if (paymentCheck?.userId && paymentCheck.userId !== userId) setPaymentCheck(null);
  if (!paymentProcessing && account !== user?.id) {
    setAccount(user?.id);
    clearPaymentSession();
  }
  // Counts refusals of a used trial: the next session is a new one also for an unchanged address.
  const [trialRefusals, setTrialRefusals] = useState(0);
  const checkoutSessionSignature = JSON.stringify({
    trialRefusals, account,
    saleSoldOut, saleTooMany,
    locale,
    quantity,
    productId: product.id,
    email: email || null,
    bumpProductIds: Array.from(selectedBumpIds).sort(),
    // An ended special price asks for a session with the regular one.
    bumpPrices: baseBumps.filter(bump => selectedBumpIds.has(bump.bump_product_id)).map(bump => bump.bump_price),
    couponCode: coupon.appliedCoupon?.code ?? null,
    successUrl: searchParams.get('success_url') || null,
    customAmount: product.allow_custom_price ? customAmount : null,
    sessionId: product.event_mode ? eventSessionId : undefined,
    renewal, repurchase: renewal ? undefined : explicitRepurchase,
    currency: buyerCurrency ? buyer.currency : undefined,
  });
  const cartReady = !sessionQueuePending && !quantityInvalid && !coupon.isVerifyingCoupon && lastCheckoutSessionSignature === checkoutSessionSignature;
  const current = managed ? managedPaying : activeMethod === 'online' && clientSecret && cartReady;
  const order = current && buyer.order?.currency === product.currency ? buyer.order : null;
  const unit = order ? fromMinorUnits(order.items[0].listAmount / quantity, order.currency) : effectiveUnitPrice;
  const unitChanged = !product.allow_custom_price && (unit !== effectiveUnitPrice
    || (order?.baseUnitPrice != null && order.baseUnitPrice !== getEffectiveUnitPrice(pricedBase)));
  const changed = order && (unitChanged || order.amount !== toMinorUnits(localPricing.totalPayable, product.currency));
  const shownProduct = unitChanged ? { ...pricedProduct, price: unit, sale_price: null } : pricedProduct;
  const shownBase = changed && order.baseUnitPrice != null ? { ...pricedBase, price: order.baseUnitPrice, sale_price: null } : pricedBase;
  const shownBumps = changed ? availableBumps.map(bump => {
    const line = order.items.find(item => item.productId === bump.bump_product_id);
    return line ? { ...bump, bump_price: fromMinorUnits(line.listAmount, order.currency) } : bump;
  }) : availableBumps;
  const [quoteWithTax, setQuoteWithTax] = useState<TaxQuote>();
  const taxQuote = current && !managed && checkoutTaxMode === 'stripe_tax' ? quoteWithTax : undefined;
  const pricing = order ? {
    ...(changed ? priceCart(product.currency, unit, shownBumps, appliedCoupon) : localPricing), minimumApplied: order.minimumApplied,
    basePrice: fromMinorUnits(order.items[0].listAmount, order.currency),
    discountAmount: fromMinorUnits(order.discount, order.currency),
    totalPayable: fromMinorUnits(order.amount, order.currency),
  } : localPricing;
  // The notice compares the order with what the page showed before it: a sale that ends by date
  // while the checkout is open moves the local price, not the order the buyer is looking at.
  const [amountBefore, setAmountBefore] = useState<number>();
  const localAmount = toMinorUnits(localPricing.totalPayable, product.currency);
  if (!order && !Object.is(amountBefore, localAmount)) setAmountBefore(localAmount);
  const priceMoved = changed && order.amount !== amountBefore;

  const eventRegistration = () => {
    if (!eventSessionId || quantityInvalid) return null;
    if (profile) {
      const modules = validateCheckoutModules(profile, profileForm.values, { locale, currency: product.currency, termsAccepted: !user });
      profileForm.setErrors(modules.success ? [] : modules.errors);
      if (!modules.success) return null;
    }
    // A guest's button stays disabled until the terms are accepted.
    return { sessionId: eventSessionId, quantity, bumpProductIds: Array.from(selectedBumpIds),
      moduleValues: profile ? profileForm.values : {}, termsAccepted: !user, locale: locale === 'pl' ? 'pl' as const : 'en' as const };
  };
  // A refused check with no input of its own on a free date (the address has one only in the free section).
  const unshownError = profileForm.errors.find(e => e.field === 'buyer.email' || !profile?.modules.some(m => m.id === e.field.split('.')[0]));
  const handleEventRefused = (code: 'sold_out' | 'event_price_changed') => {
    setEventNotice({ key: checkoutSessionSignature, message: eventText(code === 'sold_out' ? 'freeSoldOut' : 'freePriceChanged') });
    void refreshEvents();
  };
  const linkNotice = searchParams.get('event_notice');

  // Free-access flow (shared by PWYW=0 and full-discount coupons)
  const pwyw = useFreeAccess({
    eventOrder: isFreeEvent ? eventRegistration : undefined,
    onEventRefused: handleEventRefused,
    user,
    product,
    collectTermsOfService,
    onAccessGranted: grantAccess,
    email: formEmail ?? email ?? '',
    onEmailChange: setFormEmail,
    onError: setError,
    couponCode: isFullDiscountCoupon ? coupon.appliedCoupon?.code ?? null : null,
    customFieldValues: customFieldDefs.length > 0 ? customFieldValues : undefined,
    onFieldErrors: setCustomFieldErrors,
  });

  // Validate product-defined custom fields before claiming a free/coupon grant,
  // mirroring the paid flow. Reuses the canonical validator (same rules server-side).
  const claimFreeAccess = useCallback(async () => {
    if (customFieldDefs.length > 0) {
      const validation = validateCustomFieldValues(customFieldDefs, customFieldValues, { requireAll: true });
      if (!validation.ok) {
        setCustomFieldErrors(validation.errors);
        return;
      }
      setCustomFieldErrors({});
    }
    await pwyw.handlePwywFreeAccess();
  }, [customFieldDefs, customFieldValues, pwyw]);

  const cartItems = [{ item_id: product.id, item_name: product.canonical_name ?? product.name, price: effectiveUnitPrice, quantity },
    ...availableBumps.filter(bump => selectedBumpIds.has(bump.bump_product_id)).map(bump => ({
      item_id: bump.bump_product_id, item_name: bump.bump_product_name, price: bump.bump_price, quantity: 1,
    }))];
  useCartTracking(purchaseStarted || managedPaying, { currency: product.currency,
    value: cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0), items: cartItems }, track);

  // Track view_item and begin_checkout on mount
  useEffect(() => {
    if (!buyer.ready || trackingFired.current) return;
    trackingFired.current = true;

    const trackingData = {
      value: effectiveUnitPrice,
      currency: product.currency,
      items: [{
        item_id: product.id,
        item_name: product.canonical_name ?? product.name,
        price: effectiveUnitPrice,
        quantity: 1,
      }],
    };

    track('view_item', trackingData);

  }, [product, track, effectiveUnitPrice, buyer.ready]);

  useEffect(() => {
    if (!(purchaseStarted || managedPaying) || checkoutTrackingFired.current) return;
    checkoutTrackingFired.current = true;
    track('begin_checkout', { value: effectiveUnitPrice, currency: product.currency,
      items: [{ item_id: product.id, item_name: product.canonical_name ?? product.name, price: effectiveUnitPrice, quantity: 1 }] });
  }, [purchaseStarted, managedPaying, checkoutVisit, track, effectiveUnitPrice, product]);

  const { setOrder, refuse, refresh } = buyer;
  const resumeCheckout = useCallback((declined?: boolean) => {
    if (paymentCheck) forgetFinishedSession(product.slug, paymentCheck.clientSecret.split('_secret_')[0]);
    handleConfirmationChange(false);
    setPaymentMessage(paymentCheck?.message ?? (declined ? statusText('paymentDeclined') : undefined));
    setError(null);
    sessionQueue.reset();
    clearPaymentSession();
    setOrder(null);
    setPaymentCheck(null);
  }, [sessionQueue, clearPaymentSession, setOrder, paymentCheck, product.slug, handleConfirmationChange, statusText]);

  const transferCardSession = async () => {
    await sessionQueue.settled();
    if (currentBuyer.current !== buyerVisit) throw new Error('Checkout buyer changed');
    return ownCheckoutSession(sessionKey, userId);
  };
  const handleTransferCardAnswer = (card: { clientSecret: string; bindingToken: string }, status: number, code?: string) => {
    if (status === 409 && needsPaymentCheck(code)) {
      if (userId && currentBuyer.current.userId !== userId) return false;
      setPaymentCheck({ ...card, userId, code });
      return true;
    }
    // A placed order leaves no session behind. Otherwise it may be closed already: the next card payment only names it.
    if (status === 200 || code === 'CHECKOUT_BINDING') forgetFinishedSession(product.slug, card.clientSecret.split('_secret_')[0]);
    else closeRememberedCheckoutSession(sessionKey, card.clientSecret);
    sessionQueue.reset();
    clearPaymentSession();
    return false;
  };

  // One request at a time; superseded responses remain available for replacement.
  useEffect(() => {
    if (departed.current) return;
    if (paymentCheck) {
      confirmationPending.current = true;
      sessionQueue.pause();
      return () => { confirmationPending.current = false; };
    }
    if (paymentProcessing || activeMethod !== 'online' || coupon.isVerifyingCoupon) {
      sessionQueue.pause();
      return;
    }
    // The payment form is off the page, so its closed session must not come back with it.
    if (isFreeAccess || error || hasAccess || isFunnelTest) {
      clearPaymentSession();
      const saved = isFreeAccess && !authLoading && !isFunnelTest
        ? (managed ? readManagedSession : readRememberedCheckoutSession)(sessionKey, userId) : null;
      sessionQueue.update(null, isFreeAccess ? 'cart' : undefined, saved ? { userId, clientSecret: saved.clientSecret, bindingToken: saved.bindingToken } : undefined);
      return;
    }
    if (clientSecret && serverUpdateSession !== clientSecret) {
      sessionQueue.pause();
      return;
    }
    if (eventNotice?.key === checkoutSessionSignature || !eventEmailReady || quantityInvalid || !eventReady || !purchaseStarted || authLoading || saleTooMany ||
      !!customAmountError) {
      sessionQueue.update(null, quantityInvalid || customAmountError ? 'cart' : undefined);
      return;
    }

    sessionQueue.update({
      key: checkoutSessionSignature,
      run: async (previous, cartChanged) => {
        const update = async () => {
          const attribution = await readBrowserAttribution();
          // One wait covers the retries too: Stripe Elements bounds the whole server update.
          const signal = AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS);
          // A page that comes back has no session in memory: the one this tab remembered continues,
          // unless the page closed it on the way out; then it is only named as the buyer's own.
          // The page continues only the current buyer's session, also while it still holds another one.
          const held = previous?.userId === userId ? previous : null;
          const remembered = held ? undefined : readRememberedCheckoutSession(sessionKey, userId);
          const own = remembered?.closed ? { clientSecret: remembered.clientSecret, bindingToken: remembered.bindingToken } : undefined;
          let prior = held ?? (own ? null : remembered) ?? null;
          const send = () => fetch('/api/create-payment-intent', {
            signal,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              productId: product.id,
              locale,
              quantity,
              sessionId: product.event_mode ? eventSessionId : undefined,
              clientSecret: prior?.clientSecret,
              cancelAction: (held && cartChanged) || undefined,
              bindingToken: prior?.bindingToken ?? undefined,
              ownSession: own,
              email: email?.trim() || undefined,
              bumpProductIds: selectedBumpIds.size > 0 ? Array.from(selectedBumpIds) : undefined,
              couponCode: coupon.appliedCoupon?.code,
              successUrl: searchParams.get('success_url') || undefined,
              customAmount: product.allow_custom_price ? customAmount : undefined,
              customFieldValues: customFieldDefs.length > 0 ? customFieldValues : undefined,
              saleSoldOut: saleSoldOut || undefined,
              renewal, repurchase: renewal ? undefined : explicitRepurchase,
              currency: buyerCurrency ? buyer.currency : undefined,
              attribution,
            }),
          });
          let response = await send();
          // Another update of the same session is still running (e.g. a second tab): retry shortly.
          for (let attempt = 1; response.status === 409 && !product.event_mode && attempt <= 5; attempt++) {
            const busy = await response.clone().json().catch(() => ({})) as { code?: string };
            if (busy.code !== CHECKOUT_UPDATE_IN_PROGRESS) break;
            await new Promise(resolve => setTimeout(resolve, 500 * attempt));
            response = await send();
          }
          // A remembered session the server no longer takes is dropped and the checkout opens once without it.
          if (!held && prior && response.status === 403) {
            forgetCheckoutSession(sessionKey, userId);
            prior = null;
            response = await send();
          }
          if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            const attempt = data.cardSession ?? prior ?? own;
            if (attempt?.clientSecret && response.status === 409 && needsPaymentCheck(data.code) && (!userId || currentBuyer.current.userId === userId)) {
              sessionQueue.pause();
              setPaymentCheck({ userId, clientSecret: attempt.clientSecret, bindingToken: attempt.bindingToken, code: data.code });
              throw new Error(data.code);
            }
            if (onRenewalRefused && data.code?.startsWith('renewal_')) {
              sessionQueue.pause();
              onRenewalRefused(data);
              throw new Error(data.code);
            }
            if (data.code === SALE_UNITS_CODE) throw Object.assign(new Error(data.error), { saleLeft: data.left as number });
            if (product.event_mode && data.code !== CHECKOUT_EXPIRED.code && (response.status === 409 || response.status === 429)) {
              throw Object.assign(new Error(eventText(response.status === 429 ? 'holdLimit' : data.error === 'sold_out' ? 'soldOut' : 'priceChanged')), { eventAvailability: true });
            }
            throw Object.assign(new Error(getCheckoutRequestError(response.status, data.error, t('createSessionError'), t('requestRateLimit'), { code: data.code, messages: { AMOUNT_BELOW_MINIMUM: t('amountBelowMinimum'), COUPON_OWNED_PRODUCT: t('couponOwnedProduct'), MAINTENANCE: t('shopMaintenance'), [CHECKOUT_EXPIRED.code]: t('sessionExpired'), [CHECKOUT_UPDATE_IN_PROGRESS]: t('createSessionError') } })), { details: data.details, code: data.code });
          }
          const data = await response.json() as CheckoutSessionResponse;
          if (data.freeAccess) forgetCheckoutSession(sessionKey, userId);
          else rememberCheckoutSession(sessionKey, userId, data);
          return { ...data, userId, receivedAt: performance.now() };
        };
        const runner = previous?.clientSecret === clientSecret ? serverUpdate.current : null;
        if (!runner) return update();
        let updated: CheckoutSessionResponse | undefined;
        try {
          await runner(async () => { updated = await update(); });
        } catch (error) {
          // A replacement session is mounted separately; refreshing the old one may fail.
          if (!updated?.clientSecret || updated.clientSecret === previous?.clientSecret) throw error;
        }
        if (!updated) throw new Error(t('createSessionError'));
        return updated;
      },
      apply: data => {
        if (data.endedBumpOffers?.length) endOffers(data.endedBumpOffers);
        setSessionTrialDays(data.trialDays);
        setEventNotice(null);
        if (data.freeAccess) {
          grantAccess();
          return;
        }
        setOrder(data.currency && data.items ? data as CheckoutAmounts : null);
        setLastCheckoutSessionSignature(checkoutSessionSignature);
        setClientSecret(data.clientSecret ?? null);
        setCheckoutSessionId(data.checkoutSessionId ?? null);
        setBindingToken(data.bindingToken ?? null);
        setSessionDeadline(data.expiresInSeconds === undefined ? undefined : (data.receivedAt ?? performance.now()) + data.expiresInSeconds * 1000);
      },
      fail: err => {
        if (err instanceof Error && 'saleLeft' in err) {
          setSaleLeft(err.saleLeft as number);
          clearPaymentSession();
          return;
        }
        if (err instanceof Error && 'eventAvailability' in err) {
          setEventNotice({ key: checkoutSessionSignature, message: err.message });
          clearPaymentSession();
          void refreshEvents();
          return;
        }
        const code = quote && err instanceof Error && 'code' in err ? String(err.code) : '';
        if (code in CURRENCY_REFUSALS) {
          refuse(CURRENCY_REFUSALS[code]);
          return;
        }
        if (code === 'INVALID_CUSTOM_AMOUNT') {
          setAwaitingAmount(true);
          setCustomAmountInput('');
          void refresh();
          return;
        }
        if (err instanceof Error && err.message === 'You already have access to this product') {
          grantAccess();
          return;
        }
        if (err instanceof Error && err.message === 'Invalid custom field values' && 'details' in err) {
          setCustomFieldErrors(err.details as Record<string, string>);
          setError(t('createSessionError'));
          return;
        }
        // A request the browser stopped waiting for carries a browser message ("signal timed out").
        if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
          setError(t('createSessionError'));
          return;
        }
        setError(err instanceof Error ? err.message : t('loadError'));
      },
    });
  }, [
    renewal, sessionKey, onRenewalRefused, managed, paymentCheck, paymentProcessing, activeMethod, coupon.isVerifyingCoupon, quantityInvalid, checkoutVisit, eventNotice,
    eventReady, eventEmailReady, eventSessionId, refreshEvents, eventText, purchaseStarted, hasAccess, error, authLoading,
    product, email, locale, quantity, selectedBumpIds, coupon.appliedCoupon, searchParams, t,
    customAmount, customAmountError, isFunnelTest, isFreeAccess, grantAccess,
    saleSoldOut, saleTooMany, buyerCurrency, buyer.currency, quote, setOrder, refuse, refresh,
    checkoutSessionSignature, explicitRepurchase, sessionQueue, clearPaymentSession, customFieldDefs, customFieldValues, clientSecret, serverUpdateSession,
    userId, endOffers,
  ]);

  const handleSignOutAndCheckout = async () => {
    try {
      await signOutAndRedirectToCheckout();
      window.location.reload();
    } catch (err) {
      console.error('[PaidProductForm] Sign out error:', err);
    }
  };

  const checkoutFormClassName = layoutMode === 'embedded'
    ? 'w-full'
    : PANEL_END_CLASSNAME;

  // The choice sits beside the price: in the showcase, or above the form when that shows no price.
  const pricedInShowcase = layoutMode === 'standalone' && !product.allow_custom_price;
  const freeAccessSection = buyer.ready && (!isSubscription || isPwywSubscription) && (
        <PwywSection
          product={product}
          user={user}
          customAmount={customAmount}
          customAmountInput={customAmountInput}
          customAmountError={amountUntouched ? null : customAmountError}
          isFreeAccess={isFreeAccess && !clientSecret && !sessionQueuePending && !authLoading}
          isFullDiscountCoupon={isFullDiscountCoupon}
          hasAccess={hasAccess}
          error={error}
          pwyw={{ ...pwyw, handlePwywFreeAccess: claimFreeAccess }}
          onAmountInputChange={(value) => {
            setAwaitingAmount(false);
            setCustomAmountInput(value);
          }}
          onPresetClick={(preset) => {
            setCustomAmountInput(preset.toLocaleString(locale, { useGrouping: false }));
            setError(null);
          }}
          collectTermsOfService={collectTermsOfService}
          eventRegistration={isFreeEvent ? { action: eventText('register'), guestNote: eventText('freeSeatAfterClick') } : undefined}
        />
      );

  const renderCheckoutForm = () => paymentCheck ? (
    <div className={checkoutFormClassName}>
      <PaymentCheck productId={product.id} slug={product.slug} attempt={paymentCheck} onClosed={resumeCheckout} />
    </div>
  ) : (
    <div className={checkoutFormClassName}>
      {paymentMessage && <p role="alert" className="mb-4 text-sf-danger">{paymentMessage}</p>}
      {/* Funnel Test Banner */}
      {isFunnelTest && <FunnelTestBanner />}

      {/* OTO Countdown Banner */}
      {oto.isOtoMode && oto.otoInfo?.valid && oto.otoInfo.expires_at && !oto.otoExpired && (
        <OtoCountdownBanner
          expiresAt={oto.otoInfo.expires_at}
          discountType={oto.otoInfo.discount_type || 'percentage'}
          discountValue={quote && oto.otoInfo.discount_type === 'fixed' ? buyerPrice(oto.otoInfo.discount_value || 0, quote, false) : oto.otoInfo.discount_value || 0}
          currency={product.currency}
          onExpire={oto.handleOtoExpire}
        />
      )}

      {/* PWYW Section — one-time products and subscriptions with a buyer-chosen amount. */}
      {/* Custom checkout fields on the free-access path (PWYW=0 or 100% coupon).
          The paid path renders these inside the Stripe checkout card, which is
          hidden when isFreeAccess — so render them here too, with the same state,
          so the buyer can fill them (e.g. license domain) before claiming. */}
      {isFreeAccess && !hasAccess && !error && customFieldDefs.length > 0 && (
        <div className="mb-6 p-5 bg-sf-raised backdrop-blur-sm rounded-2xl border border-sf-border">
          <CustomCheckoutFieldsForm
            fields={customFieldDefs}
            values={customFieldValues}
            onChange={(next) => {
              setCustomFieldValues(next);
              if (Object.keys(customFieldErrors).length > 0) setCustomFieldErrors({});
            }}
            errors={customFieldErrors}
          />
        </div>
      )}

      <fieldset disabled={paymentProcessing} hidden={managedPaying}>
      {buyerCurrency && !pricedInShowcase && <div className="mb-4"><CurrencySelect buyer={buyer} disabled={paymentProcessing} /><CurrencyHint buyer={buyer} /></div>}
      {!isFreeEvent && freeAccessSection}

      {/* Order Bumps */}
      {buyer.ready && !isSubscription && !hasAccess && !error && (!isFreeAccess || isFreeEvent) && !renewal && searchParams.get('hide_bump') !== 'true' && (
        <OrderBumpList
          bumps={shownBumps}
          selectedBumpIds={selectedBumpIds}
          onToggle={toggleBump}
        />
      )}

      {/* Quantity comes first: it sets the amount the coupon and payment below apply to. */}
      {!renewal && quantityConfig && !isPwywFree && (quantityConfig.mode === 'product_page' || (quantityConfig.mode === 'checkout' && !hasAccess && !isFunnelTest)) && (
        <>
          <CheckoutQuantityField config={effectiveQuantityConfig!} value={quantityInput} onChange={changeQuantity} invalid={quantityInvalid} />
          {seatsLeft !== null && <p role="status" className="mb-4 text-sm">{eventText('seatsLeft', { count: seatsLeft })}</p>}
        </>
      )}

      {/* Coupon Field — still shown for full-discount coupons so the user can
          review/remove the applied code before confirming free access. */}
      {buyer.ready && !isSubscription && !hasAccess && !error && !isPwywFree && eventReady && !renewal && (
        <CouponField
          priceIncludesVat={product.price_includes_vat ?? true}
          vatDisplay={managed ? undefined : getVatDisplay({ taxMode: checkoutTaxMode, vatRate: product.vat_rate, vatExempt: product.vat_exempt, priceIncludesVat: product.price_includes_vat })}
          couponCode={coupon.couponCode}
          appliedCoupon={appliedCoupon}
          noPriceReduction={coupon.appliedCoupon?.discount_type === 'set_price' && pricing.discountAmount === 0}
          minimumApplied={!!coupon.appliedCoupon && pricing.minimumApplied}
          isVerifying={coupon.isVerifyingCoupon}
          couponError={coupon.couponError}
          currency={product.currency}
          showCouponInput={coupon.showCouponInput}
          onCodeChange={coupon.setCouponCode}
          onApply={() => coupon.handleVerifyCoupon(coupon.couponCode)}
          onRemove={coupon.removeCoupon}
        />
      )}

      </fieldset>

      {/* Checkout Card */}
      {!(isFreeAccess && !isFreeEvent && !error && !hasAccess) && (
        <div className="bg-sf-raised backdrop-blur-md rounded-2xl p-4 sm:p-6 border border-sf-border relative overflow-hidden">
          {coupon.isVerifyingCoupon && (
            <div className="absolute top-0 left-0 h-0.5 bg-sf-accent-bg animate-pulse w-full" />
          )}

          <h2 className="text-xl font-semibold text-sf-heading mb-4">{renewal ? renewalText('summary', { days: renewal.shown_days }) : t('purchaseTitle')}</h2>
          {linkNotice && !hasAccess && <p role="alert" className="mb-4 text-sm text-sf-danger">
            {eventText(linkNotice === 'sold_out' ? 'freeSoldOut' : linkNotice === 'event_price_changed' ? 'freePriceChanged' : 'freeLinkUnavailable')}
          </p>}

          {product.event_mode && <>
            <fieldset disabled={paymentProcessing}><EventSessions sessions={eventSessions} currency={product.currency} selected={eventSessionId} onSelect={id => { setEventSessionId(id); setError(null); }} /></fieldset>
            {eventLoadError && <p role="alert">{eventText('loadError')}</p>}
            {eventNotice?.key === checkoutSessionSignature && <div role="alert" className="mb-4 text-sf-danger">
              <p>{eventNotice.message}</p>
              <button type="button" onClick={() => { setEventNotice(null); void refreshEvents(); }}>{eventText('chooseSession')}</button>
            </div>}
          </>}

          {product.event_mode && activeMethod === 'online' && !purchaseStarted && !user?.email && !hasAccess && !isFunnelTest && !isFreeAccess && eventReady && (
            <form onSubmit={event => { event.preventDefault(); commitEventEmail(); }}>
              <label className="mb-4 block">{eventText('email')}<input id="buyer.email" type="email" required maxLength={254} value={formEmail ?? email ?? ''} onChange={event => setFormEmail(event.target.value)} onBlur={commitEventEmail} className="mt-1 block w-full rounded border border-sf-border p-3" /></label>
            </form>
          )}

          {isFreeEvent && !hasAccess && !isFunnelTest && <>
            {profile && <CheckoutProfileFields profile={profile} state={profileForm} errors={profileForm.errors} disabled={false} />}
            {unshownError && <p role="alert" className="my-3 text-sm text-sf-danger">{t(unshownError.field === 'buyer.email' ? 'invalidEmail' : 'profile.fixFields')}</p>}
            {freeAccessSection}
          </>}

          {profile && !managed && !hasAccess && !isFunnelTest && !isFreeAccess && <>
            <CheckoutProfileFields profile={profile} state={profileForm} errors={profileForm.errors} disabled={paymentProcessing} />
            {transferTooLate && <p role="note" className="my-4 text-sm text-sf-muted">{bt('transferTooLate', { hours: reservationHours ?? 0 })}</p>}
            {transferPossible && quote && <TransferNotice buyer={buyer} disabled={paymentProcessing} />}
            {transferAllowed && <fieldset className="my-4 space-y-3"><legend className="font-semibold">{bt('method')}</legend>
              {activeMethod === null && <p role="status" className="text-sm text-sf-muted">{bt('chooseMethod')}</p>}
              {(['online', 'transfer'] as const).map(value => <label key={value} className="flex items-center gap-2 rounded-lg border border-sf-border p-3"><input type="radio" name="payment-method" value={value} checked={activeMethod === value} disabled={!interactive || paymentProcessing} onChange={() => { setMethod(value); setError(null); }} />{bt(value, { days: transfer?.dueDays ?? 14 })}</label>)}
              {activeMethod === 'transfer' && reservationHours !== null && <p className="text-sm text-sf-muted">{bt('reservationNotice', { hours: reservationHours })}</p>}
              {activeMethod === 'transfer' && !transfer?.accessOnPlacement && <p className="text-sm text-sf-muted">{bt('accessAfterPayment')}</p>}
            </fieldset>}
            {activeMethod === 'transfer' && eventReady && <BankTransferForm cardSession={transferCardSession} onCardAnswer={handleTransferCardAnswer} shownUnitPrice={effectiveUnitPrice} onPriceChange={setTransferPrice}
              consent={deliveryConsent} onSaleUnits={left => { setTransferPrice(null); setSaleLeft(left); }} saleSoldOut={saleSoldOut} termsAccepted={termsAccepted} onTermsAcceptedChange={setTermsAccepted} onProcessingChange={setPaymentProcessing} collectTermsOfService={collectTermsOfService} isGuest={!user} disabled={quantityInvalid || authLoading} moduleErrors={profileForm.errors} onModuleErrors={profileForm.setErrors} product={baseProduct} email={user?.email ?? formEmail ?? email ?? ''} lockedEmail={!!user?.email} onEmailChange={value => { setFormEmail(value); setEmail(value); }} moduleValues={profileForm.values} sessionId={eventSessionId} bumpIds={Array.from(selectedBumpIds)} shownBumpOffers={baseBumps.filter(bump => bump.offerEndsAt !== undefined && selectedBumpIds.has(bump.bump_product_id)).map(bump => bump.bump_product_id)} onBumpOffersEnded={endOffers} couponCode={coupon.appliedCoupon?.code} fields={customFieldDefs} values={customFieldValues} onValuesChange={setCustomFieldValues} />}
          </>}

          {/* Missing Config Alert */}
          {activeMethod === 'online' && !config.stripePublishableKey && (
            <div className="mb-4 p-4 bg-sf-danger-soft border border-sf-danger/20 rounded-lg">
              <div className="flex items-start">
                <svg className="w-5 h-5 text-sf-danger mt-0.5 mr-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.732-.833-2.5 0L4.268 15.5c-.77.833.192 2.5 1.732 2.5z" />
                </svg>
                <div>
                  <h3 className="text-sm font-bold text-sf-danger">Configuration Error</h3>
                  <p className="text-xs text-sf-danger mt-1">
                    Stripe API key is missing. Please check your environment variables (STRIPE_PUBLISHABLE_KEY).
                  </p>
                </div>
              </div>
            </div>
          )}

          {priceMoved && !saleSoldOut && <p role="alert" className="mb-4 text-sm font-medium text-sf-warning">{t('orderPriceChanged')}</p>}
          {(saleSoldOut || saleTooMany) && (
            <p role="alert" data-testid="sale-units-notice" className="mb-4 text-sm font-medium text-sf-danger">
              {saleSoldOut ? t('saleSoldOut') : t('saleUnitsLeft', { count: saleLeft ?? 0 })}
            </p>
          )}
          {error && (
            <div className="mb-4 p-6 bg-sf-danger-soft border border-sf-danger/20 rounded-xl backdrop-blur-sm">
              <div className="flex items-center">
                <div className="flex-shrink-0 w-10 h-10 bg-sf-danger-soft rounded-full flex items-center justify-center mr-4">
                  <svg className="w-5 h-5 text-sf-danger" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-sf-danger mb-1">{t('paymentError')}</h3>
                  <p className="text-sf-danger text-sm">{error}</p>
                  {product.event_mode && <button type="button" onClick={() => { setError(null); void refreshEvents(); }}>{eventText('chooseSession')}</button>}
                  {!product.event_mode && error === t('sessionExpired') && <div className="mt-3"><RestartCheckoutButton onClick={() => setError(null)} /></div>}
                </div>
              </div>
            </div>
          )}

          {hasAccess && (
            <AccessGrantedCard countdown={countdown} onGoToProduct={handleRedirectToProduct} />
          )}

          {/* Funnel test: Complete Test button instead of Stripe */}
          {isFunnelTest && !error && !hasAccess && (
            <button
              onClick={grantAccess}
              className="w-full py-4 px-6 bg-sf-warning hover:bg-sf-warning/90 text-sf-inverse font-bold rounded-xl transition-all active:scale-[0.98] text-lg"
            >
              {t('funnelTest.completeButton')}
            </button>
          )}

          {!buyer.ready && <PaymentFormSkeleton />}
          {buyer.ready && !isFunnelTest && !error && !hasAccess && !isFreeAccess && eventReady && !amountUntouched && (
            <OrderSummary
              productName={quantity > 1 ? `${product.name} × ${quantity}` : product.name}
              currency={product.currency}
              basePrice={pricing.basePrice}
              discountAmount={pricing.discountAmount}
              totalGross={taxQuote?.amount ?? pricing.totalPayable}
              stripeTax={taxQuote?.tax}
              totalNet={pricing.totalNet}
              vatRate={managed ? null : pricing.vatRate}
              vatExempt={!managed && product.vat_exempt}
              vatExemptNote={product.vat_exempt_note}
              taxMode={checkoutTaxMode}
              quantityInvalid={quantityInvalid}
              customAmountError={product.allow_custom_price ? customAmountError : null}
              appliedCoupon={appliedCoupon ?? undefined}
              bumpProducts={shownBumps}
              selectedBumpIds={selectedBumpIds}
              intervalLabel={isSubscription ? formatBillingIntervalLabel(product.billing_interval, product.billing_interval_count, locale) : undefined}
              trialDays={trialDays}
            />
          )}
          {quote && buyer.order && clientSecret && !isFunnelTest && !error && !hasAccess && !isFreeAccess && !customAmountError && (
            <CurrencySummary buyer={buyer} disabled={paymentProcessing} total={taxQuote?.amount ?? pricing.totalPayable} stripeTax={taxQuote?.tax}
              taxAdded={!taxQuote && checkoutTaxMode === 'stripe_tax' && [product, ...availableBumps.filter(bump => selectedBumpIds.has(bump.bump_product_id))].some(item => item.price_includes_vat === false)}
              baseTotal={product.allow_custom_price ? null
              : priceCart(baseProduct.currency, getEffectiveUnitPrice(shownBase), baseBumps, coupon.appliedCoupon).totalPayable} />
          )}
          {trialDays && searchParams.get('coupon') && <p role="status" className="my-3 text-sm text-sf-body">{t('trial.unsupportedCoupon')}</p>}

          {!isFunnelTest && !error && !hasAccess && !isFreeAccess && activeMethod === 'online' && purchaseStarted && !quantityInvalid && !customAmountError && !clientSecret && <PaymentFormSkeleton />}

          {!isFunnelTest && !error && !hasAccess && !isFreeAccess && stripePromise && clientSecret && (
            <div hidden={activeMethod !== 'online'} data-checkout-session-id={cartReady ? checkoutSessionId : undefined}>
              <CustomPaymentForm
                onRenewalRefused={onRenewalRefused}
                consent={deliveryConsent}
                renderInSession={stripeFields => (
                  <CheckoutElementsProvider
                    key={`${product.id}-${checkoutSessionId || clientSecret}-${resolvedTheme}`}
                    stripe={stripePromise}
                    options={{
                      clientSecret,
                      elementsOptions: {
                        appearance: {
                          theme: resolvedTheme === 'dark' ? 'night' : 'stripe',
                          variables: {
                            colorPrimary: '#3b82f6',
                            ...(resolvedTheme === 'dark' ? {
                              colorBackground: '#1e293b',
                              colorText: '#ffffff',
                            } : {}),
                            colorDanger: '#ef4444',
                            fontFamily: 'system-ui, sans-serif',
                            borderRadius: '8px',
                          },
                        },
                      },
                    } satisfies StripeCheckoutElementsSdkOptions}
                  >{stripeFields}</CheckoutElementsProvider>
                )}
                termsAccepted={termsAccepted}
                onTermsAcceptedChange={setTermsAccepted}
                cartSignature={checkoutSessionSignature}
                quantityInvalid={!cartReady}
                cartUpdating={!cartReady && !quantityInvalid}
                onRegisterServerUpdate={registerServerUpdate}
                product={product}
                accountEmail={user?.email}
                email={user?.email ?? formEmail ?? email}
                invoice={invoice}
                profileForm={profileForm}
                profileHandled={!!profile}
                onProcessingChange={setPaymentProcessing}
                onEmailChange={setFormEmail}
                onEmailCommit={commitGuestEmail}
                bumpProducts={shownBumps}
                selectedBumpIds={selectedBumpIds}
                onChangeAccount={handleSignOutAndCheckout}
                customAmountError={product.allow_custom_price ? customAmountError : null}
                clientSecret={clientSecret || undefined}
                bindingToken={bindingToken || undefined}
                sessionDeadline={sessionDeadline}
                onConfirmationChange={handleConfirmationChange}
                onConfirmationUnknown={(message, code) => setPaymentCheck({ userId: account ?? null, clientSecret, bindingToken, message, code })}
                pricing={pricing}
                onTaxQuote={setQuoteWithTax}
                paymentMethodOrder={paymentMethodOrder}
                expressCheckoutConfig={expressCheckoutConfig}
                taxMode={checkoutTaxMode}
                customFieldDefs={customFieldDefs}
                customFieldValues={customFieldValues}
                onCustomFieldValuesChange={setCustomFieldValues}
                customFieldErrors={customFieldErrors}
                onCustomFieldErrorsChange={setCustomFieldErrors}
                isGuest={!user}
                collectTermsOfService={collectTermsOfService}
                details={details}
                trialDays={trialDays}
                onTrialUsed={address => {
                  // A new session for this address shows what is due today before the buyer pays.
                  setSessionTrialDays(null);
                  setTrialRefusals(count => count + 1);
                  setFormEmail(address);
                  setEmail(address);
                }}
                onSessionExpired={async () => {
                  confirmationPending.current = false;
                  setPaymentProcessing(false);
                  await sessionQueue.update(null);
                  if (product.event_mode) await refreshEvents();
                  clearPaymentSession();
                  setCheckoutVisit(value => value + 1);
                }}
                onCouponUnavailable={coupon.invalidateCoupon}
                onSaleUnits={setSaleLeft}
              />
            </div>
          )}
          {managed && buyer.ready && !isFunnelTest && !error && !hasAccess && !isFreeAccess && (
            <ManagedCheckout
              productId={product.id} slug={sessionKey} userId={user?.id ?? null} stripe={stripePromise}
              disabled={authLoading || coupon.isVerifyingCoupon || quantityInvalid || saleTooMany}
              askEmail={!user && !!coupon.appliedCoupon}
              email={formEmail ?? email ?? ''}
              onEmailChange={value => { setFormEmail(value); setEmail(value); }}
              askTerms={shouldShowTosCheckbox(collectTermsOfService, !user)}
              termsAccepted={termsAccepted} onTermsChange={setTermsAccepted}
              validate={() => {
                const fields = validateCustomFieldValues(customFieldDefs, customFieldValues, { requireAll: true });
                setCustomFieldErrors(fields.ok ? {} : fields.errors);
                const terms = !shouldShowTosCheckbox(collectTermsOfService, !user) || termsAccepted;
                if (!terms) document.getElementById('terms-checkbox')?.focus();
                return fields.ok && terms;
              }}
              buildBody={async () => ({
                locale, quantity,
                email: (formEmail ?? email)?.trim() || undefined,
                bumpProductIds: selectedBumpIds.size > 0 ? Array.from(selectedBumpIds) : undefined,
                couponCode: coupon.appliedCoupon?.code,
                successUrl: searchParams.get('success_url') || undefined,
                customFieldValues, termsAccepted, renewal, repurchase: renewal ? undefined : explicitRepurchase,
                moduleValues: profile ? profileForm.values : undefined,
                saleSoldOut: saleSoldOut || undefined,
                attribution: await readBrowserAttribution(),
              })}
              onPaymentCheck={setPaymentCheck}
              onRefused={(refusal: ManagedRefusal) => {
                if (onRenewalRefused && refusal.code?.startsWith('renewal_')) return onRenewalRefused(refusal as RenewalRefusal);
                if (refusal.details) setCustomFieldErrors(refusal.details);
                if (refusal.errors) profileForm.setErrors(refusal.errors as never);
                if (refusal.code === SALE_UNITS_CODE) setSaleLeft(refusal.left ?? 0);
                if (refusal.error === 'You already have access to this product') grantAccess();
              }}
              onFreeAccess={grantAccess}
              onOrder={setOrder}
            >
              {profile && <CheckoutProfileFields profile={profile} state={profileForm} errors={profileForm.errors} disabled={false} />}
              {customFieldDefs.length > 0 && <CustomCheckoutFieldsForm fields={customFieldDefs} values={customFieldValues}
                onChange={next => { setCustomFieldValues(next); setCustomFieldErrors({}); }} errors={customFieldErrors} />}
            </ManagedCheckout>
          )}
        </div>
      )}
      {/* Outside the card: an offer stays refusable also when the code makes it free. */}
      {!renewal && !isFunnelTest && !hasAccess && <OtoDeclineButton />}
    </div>
  );

  if (layoutMode === 'embedded') {
    // Host template (e.g. tip-jar) provides chrome + product info; we render
    // ONLY the form column so the page doesn't duplicate showcase / wrapper.
    return (
      <div className="w-full p-4 sm:p-6 lg:p-8 bg-sf-base border border-sf-border shadow-[var(--sf-shadow-accent)] backdrop-blur-md rounded-2xl">
        {renderCheckoutForm()}
      </div>
    );
  }

  return (
    <div className="flex justify-center items-start min-h-screen bg-gradient-to-br from-sf-deep to-sf-raised p-4 lg:p-8">
      <div className="w-full max-w-7xl mx-auto p-4 sm:p-6 lg:p-8 bg-sf-base border border-sf-border shadow-[var(--sf-shadow-accent)] backdrop-blur-md rounded-2xl">
        <div className={TWO_COLUMN_ROW_CLASSNAME}>
          <ProductShowcase saleSoldOut={saleSoldOut || transferSaleEnded} freeWithCoupon={!paymentCheck && isFullDiscountCoupon} trialAmount={taxQuote?.amount} trialDays={trialDays} product={managed ? { ...shownProduct, vat_rate: null, vat_exempt: false } : shownProduct} taxMode={checkoutTaxMode} bundleContents={bundleContents}
            baseProduct={shownBase} buyer={buyer} disabled={paymentProcessing || !!paymentCheck} />
          {renderCheckoutForm()}
        </div>
      </div>
    </div>
  );
}
