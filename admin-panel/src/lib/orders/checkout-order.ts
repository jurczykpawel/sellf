/**
 * One pricing and order placement for every one-time Stripe checkout (Q, 2026.12.6): the product page
 * (`ui_mode: 'elements'`, /api/create-payment-intent) and the embedded checkout (`ui_mode: 'embedded_page'`,
 * /api/embed/checkout-session through CheckoutService). Both price the cart here, save it as a pending order with its
 * pricing snapshot (`placeOrder`) and hand out the client secret only once that order is saved.
 * Entry-only concerns stay in the routes: captcha, CORS and allowed domains (embed); W219 cart changes, the checkout
 * profile and buyer data (product page).
 * @see docs/agents/features/order-placement-and-checkout.md
 */
import type Stripe from 'stripe';
import type { RenewalOffer } from '@/lib/orders/renewal-checkout';
import type { SupabaseClient } from '@supabase/supabase-js';
import { chargedBumpPrice } from '@/lib/orders/bump-offer';
import { calculatePricing, toStripeCents } from '@/hooks/usePricing';
import { normalizeCouponCode } from '@/lib/coupons/normalize-code';
import { COUPON_REJECTED_MESSAGE } from '@/lib/coupons/rejection-limit';
import { LIMITED_SESSION_SECONDS } from '@/lib/checkout/holds';
import { buyerCoupon, buyerMinimum, buyerPrice } from '@/lib/fx/buyer';
import { baseAmount } from '@/lib/fx/prices';
import { validateCustomAmount } from '@/lib/payment/custom-amount';
import type { CheckoutFX } from '@/lib/fx/checkout';
import { fromMinorUnits, isBelowMinimumCharge, toMinorUnits } from '@/lib/currency/minor-units';
import {
  buildCheckoutLineSpecs, buildOrderSnapshotLines, buildStripeLineItems, computeLinePayableMinor,
  type CheckoutLineSpec, type OrderSnapshotLine,
} from '@/lib/services/checkout-line-items';
import { paymentModeError, salesMode } from '@/lib/orders/payment-mode';
import type { PaymentModeProduct } from '@/lib/orders/payment-mode';
import { renewalRef } from '@/lib/orders/renewal-checkout';
import { placeOrder } from '@/lib/orders/place-order';
import { readProductLocalizations } from '@/lib/products/localized-read';
import { ATTRIBUTION_REF_KEY } from '@/lib/attribution/store';
import { expireBoundCheckoutSession } from '@/lib/stripe/checkout-expiration';
import type { CheckoutConfig } from '@/lib/stripe/checkout-config';
import { stripeInstanceMetadata } from '@/lib/stripe/instance-marker';
import { getOrCreateStripeTaxRate } from '@/lib/stripe/tax-rate-manager';
import { PENDING_GUEST_EMAIL } from './guest-email';
import { applyTosConsent } from '@/lib/stripe/tos-consent';
import { applyAdaptivePricingOff } from '@/lib/stripe/adaptive-pricing';
import { signCheckoutBinding } from '@/lib/security/checkout-binding';
import { getEnabledPaymentMethodsForCurrency } from '@/lib/utils/payment-method-helpers';
import type { PaymentMethodConfig } from '@/types/payment-config';
import type { Database } from '@/types/database';

type SessionParams = NonNullable<Parameters<Stripe['checkout']['sessions']['create']>[0]>;
type PaymentMethodType = NonNullable<SessionParams['allowed_payment_method_types']>[number];
type OrderInsert = Database['public']['Tables']['payment_transactions']['Insert'];
type DataClient = SupabaseClient<Database>;

export type CheckoutUiMode = 'elements' | 'embedded_page';
export interface CheckoutOrderProduct extends PaymentModeProduct {
  id: string; slug: string; name: string; description?: string | null; currency: string;
  vat_exempt?: boolean | null;
  custom_price_min?: number | null;
}
export interface CheckoutOrderBump {
  product: CheckoutOrderProduct; price: number; orderBumpId: string; accessDuration: number | null;
  /** The countdown of its special price is over (or unsigned): the regular price applies. */
  offerEnded?: boolean;
}
export interface CheckoutOrderCoupon {
  id: string; code: string; discount_type: 'percentage' | 'fixed' | 'set_price'; discount_value: number;
  exclude_order_bumps?: boolean; allowed_product_ids?: string[];
}

export interface CheckoutOrderInput {
  uiMode: CheckoutUiMode;
  renewal?: RenewalOffer;
  fx?: CheckoutFX;
  product: CheckoutOrderProduct;
  /** Price of one unit before coupon: the event tier or the effective (sale) price, resolved by the entry. */
  unitPrice: number;
  quantity: number;
  /** Pay What You Want amount, already validated by the entry. */
  customAmount?: number;
  bumps: CheckoutOrderBump[];
  coupon: CheckoutOrderCoupon | null;
  email: string | null;
  userId: string | null;
  /** Signed-in one-time purchase: its claim on the product (@see lib/orders/place-order.ts). */
  claim?: string;
  locale: 'pl' | 'en' | 'auto';
  returnUrl: string;
  /** Purchase attribution reference pinned in Stripe metadata (@see lib/attribution/store.ts). */
  attributionRef?: string;
  /** Entry-only metadata (buyer fields on the product page, embed ids); pricing keys are added here. */
  metadata?: Record<string, string>;
  customFieldValues?: Record<string, unknown>;
  event?: { sessionId: string; ip: string | null };
  /** A limited code or sale: the session is payable for an hour (@see lib/checkout/holds.ts). */
  limited?: boolean;
  /** The product page: "Pay" holds the limited code and units, and completion checks that hold. */
  holdsAtPay?: boolean;
  checkoutConfig: CheckoutConfig;
  /** Product page payment methods (`payment_method_config`); the embed uses the checkout config. */
  paymentConfig: PaymentMethodConfig | null;
}

export type CheckoutOrderFailure = { ok: false; status: number; error: string; code?: string; reason?: string; offer?: RenewalOffer };

export interface CheckoutOrderPricing {
  ok: true;
  currency: string;
  fx?: CheckoutFX['quote'] & { base_currency: string; base_amount: number };
  /** Price endings used with `fx`; frozen with the rate. */
  fxRounding?: boolean;
  /** Coupon value as charged (amounts in `currency`). */
  couponDiscount: string;
  /** What is charged before exclusive VAT, in minor units; also the pending order amount. */
  totalMinor: number;
  specs: CheckoutLineSpec[];
  orderLines: OrderSnapshotLine[];
  isFree: boolean;
  minimumApplied: boolean;
  discountAmount: number;
  basePrice: number;
  isPwyw: boolean;
}

export function validateCheckoutAmount(amount: unknown, product: CheckoutOrderProduct, fx?: CheckoutFX | null) {
  if (!fx) return validateCustomAmount(amount, product);
  const { currency: base, custom_price_min: min } = product;
  const { currency, quote } = fx;
  return validateCustomAmount(amount, {
    allow_custom_price: product.allow_custom_price, currency,
    custom_price_min: min == null ? null : buyerMinimum(min, { base, currency, rate: quote.fx_rate, rounding: false }),
  });
}

const payableMinor = (specs: CheckoutLineSpec[]) => specs.reduce((sum, spec) => sum + computeLinePayableMinor(spec), 0);

/** What the checkout page shows for a saved order, in minor units. `amount` includes local VAT; the margin stays private. */
export function checkoutAmounts(pricing: CheckoutOrderPricing, baseUnitPrice?: number) {
  return {
    currency: pricing.currency,
    amount: payableMinor(pricing.specs),
    items: pricing.specs.map(spec => ({ productId: spec.productId, listAmount: spec.listAmountMinor, amount: spec.unitAmountMinor })),
    discount: toMinorUnits(pricing.discountAmount, pricing.currency),
    minimumApplied: pricing.minimumApplied,
    ...(pricing.fx ? { baseUnitPrice, fxRate: pricing.fx.fx_rate, fxRateAt: pricing.fx.fx_rate_at, fxRounding: pricing.fxRounding } : {}),
  };
}
export type CheckoutAmounts = ReturnType<typeof checkoutAmounts>;

/** PURE: the cart priced once. The line split must charge exactly the total the buyer was shown. */
export function priceCheckoutOrder(input: CheckoutOrderInput): CheckoutOrderPricing | CheckoutOrderFailure {
  const { product, quantity, fx } = input;
  const base = product.currency;
  const currency = fx?.currency ?? base;
  const quote = fx && { base, currency, rate: fx.quote.fx_rate, rounding: fx.rounding };
  const price = (amount: number) => quote ? buyerPrice(amount, quote) : amount;
  const bumps = input.bumps.map(bump => ({ ...bump, price: price(bump.price) }));
  const coupon = quote && input.coupon
    ? buyerCoupon(input.coupon, quote, input.customAmount === undefined ? { id: product.id, price: input.unitPrice, quantity,
        bumps: input.bumps.map(bump => ({ id: bump.product.id, price: bump.price })) } : undefined)
    : input.coupon;
  if (fx && input.customAmount !== undefined) {
    const valid = validateCheckoutAmount(input.customAmount, product, fx);
    if (!valid.ok) return { ok: false, status: 400, code: 'INVALID_CUSTOM_AMOUNT', error: valid.error };
  }
  const unitPrice = price(input.unitPrice);
  if (fx && ((input.customAmount === undefined && input.unitPrice > 0 && !unitPrice)
    || bumps.some((b, i) => !b.price && input.bumps[i].price > 0)
    || (coupon?.discount_type === 'set_price' && !coupon.discount_value && input.coupon?.discount_value))) {
    return { ok: false, status: 422, code: 'AMOUNT_BELOW_MINIMUM', error: 'Product price is below the minimum charge' };
  }
  const pricing = calculatePricing({
    baseProductId: product.id, productPrice: unitPrice * quantity, productCurrency: currency,
    quantity, customAmount: input.customAmount,
    bumps: bumps.map(bump => ({ id: bump.product.id, price: bump.price, selected: true })),
    coupon,
  });
  const line = (p: CheckoutOrderProduct) => ({ id: p.id, name: p.name, description: p.description, currency: fx ? currency : p.currency,
    managedTaxCode: salesMode(product) === 'managed' ? p.stripe_tax_code ?? undefined : undefined,
    vatRate: p.vat_rate, priceIncludesVat: p.price_includes_vat ?? undefined, vatExempt: p.vat_exempt ?? undefined });
  const { specs, minimumApplied } = buildCheckoutLineSpecs({
    main: line(product), mainPrice: pricing.basePrice / quantity, quantity,
    bumps: bumps.map(bump => ({ product: line(bump.product), price: bump.price })),
    coupon, taxMode: input.checkoutConfig.tax_mode,
  });
  const totalMinor = toStripeCents(pricing.totalGross, currency);
  if (specs.reduce((sum, spec) => sum + spec.unitAmountMinor, 0) !== totalMinor) {
    console.error(`[checkout-order] Line total mismatch: product=${product.id} expected=${totalMinor}`);
    return { ok: false, status: 500, error: 'Failed to initialize checkout session' };
  }
  const orderLines = buildOrderSnapshotLines(specs, {
    mainDuration: input.renewal?.duration_days,
    orderBumpIds: Object.fromEntries(input.bumps.map(bump => [bump.product.id, bump.orderBumpId])),
    accessOverrides: Object.fromEntries(input.bumps.map(bump => [bump.product.id, bump.accessDuration])),
  }).map(snapshot => input.event && snapshot.item_type === 'main_product' ? { ...snapshot, session_id: input.event.sessionId } : snapshot);
  const result: CheckoutOrderPricing = { ok: true, currency, totalMinor, specs, orderLines, isFree: pricing.isFreeWithCoupon, minimumApplied,
    couponDiscount: coupon ? `${coupon.discount_value}${coupon.discount_type === 'percentage' ? '%' : currency}` : '',
    discountAmount: pricing.discountAmount, basePrice: pricing.basePrice, isPwyw: pricing.isPwyw };
  if (fx) {
    const toBase = (minor: number) => baseAmount(minor, base, currency, fx.quote.fx_rate);
    // SQL stores the payable amount including local exclusive tax, but each discounted line before tax.
    const charge = payableMinor(specs);
    result.fx = { ...fx.quote, base_currency: base, base_amount: toBase(charge) };
    result.fxRounding = fx.rounding;
    result.orderLines = orderLines.map((snapshot, i) => ({
      ...snapshot, base_discounted_total: fromMinorUnits(toBase(specs[i].unitAmountMinor), base),
    }));
  }
  return result;
}

/** Pricing and entry metadata used to complete the Checkout Session. */
function sessionMetadata(input: CheckoutOrderInput, pricing: CheckoutOrderPricing): Record<string, string> {
  const { product, coupon } = input;
  const bumpIds = input.bumps.map(bump => bump.product.id);
  const ids = bumpIds.join(',');
  let truncated = ids;
  if (ids.length > 500) {
    truncated = ids.slice(0, 500);
    truncated = truncated.slice(0, truncated.lastIndexOf(','));
  }
  return {
    locale: input.locale === 'pl' || input.locale === 'en' ? input.locale : '',
    product_id: product.id,
    product_name: product.name,
    user_id: input.userId ?? '',
    email: input.email ?? '',
    // Multi-bump: comma-separated IDs within Stripe's 500-char limit; the order keeps the full list.
    bump_product_ids: truncated,
    bump_product_id: input.bumps[0]?.product.id ?? '',
    bump_product_name: input.bumps[0]?.product.name ?? '',
    has_bump: bumpIds.length > 0 ? 'true' : '',
    bump_count: String(bumpIds.length),
    coupon_code: coupon?.code ?? '',
    coupon_id: coupon?.id ?? '',
    has_coupon: coupon ? 'true' : 'false',
    coupon_discount: pricing.couponDiscount,
    discount_amount: pricing.discountAmount.toString(),
    custom_amount: pricing.isPwyw ? pricing.basePrice.toString() : '',
    is_pwyw: pricing.isPwyw ? 'true' : 'false',
    ...input.metadata,
    ...(input.renewal ? { sellf_renewal: 'true' } : {}),
    ...(input.attributionRef ? { [ATTRIBUTION_REF_KEY]: input.attributionRef } : {}),
  };
}

function applyProductPagePaymentMethods(checkoutSessionParams: SessionParams, paymentConfig: PaymentMethodConfig | null, currency: string): void {
  // SECURITY: Payment method configuration is applied server-side only; the client cannot override it.
  // FALLBACK STRATEGY: a missing or invalid config falls back to Stripe's dynamic payment methods, so checkout always works.
  if (!paymentConfig) {
    // Shouldn't happen (migration seed); keeps checkout working if the config table is empty or corrupted.
    console.warn('[create-payment-intent] Payment config not found, using automatic mode');
    return;
  }
  switch (paymentConfig.config_mode) {
    case 'automatic':
      // Checkout Sessions use Stripe automatic payment methods by default.
      break;
    case 'stripe_preset':
      if (paymentConfig.stripe_pmc_id) {
        checkoutSessionParams.payment_method_configuration = paymentConfig.stripe_pmc_id;
      } else {
        console.warn('[create-payment-intent] stripe_preset mode but no PMC ID, falling back to automatic');
      }
      break;
    case 'custom': {
      const enabledMethods = getEnabledPaymentMethodsForCurrency(paymentConfig, currency);
      // Apple Pay & Google Pay are card wallets: they need 'card' to appear in ExpressCheckoutElement.
      if (paymentConfig.enable_express_checkout && (paymentConfig.enable_apple_pay || paymentConfig.enable_google_pay)
        && !enabledMethods.includes('card')) {
        enabledMethods.push('card');
      }
      const checkoutPaymentMethods = enabledMethods.filter(method => method !== 'link');
      if (checkoutPaymentMethods.length > 0) {
        checkoutSessionParams.allowed_payment_method_types = checkoutPaymentMethods as PaymentMethodType[];
      } else {
        console.warn('[create-payment-intent] No payment methods match currency, falling back to automatic');
      }
      break;
    }
  }
}

/** Session parameters for either entry; the line items are the ones the order snapshot is built from. */
export async function buildCheckoutSessionParams(input: CheckoutOrderInput, pricing: CheckoutOrderPricing) {
  const instanceMetadata = await stripeInstanceMetadata();
  const metadata: Record<string, string> = { ...sessionMetadata(input, pricing), ...instanceMetadata };
  // The main product only: add-on cards on the page have no translation either.
  const texts = input.locale === 'auto' ? {} : await readProductLocalizations([input.product.id], input.locale);
  const lineItems = await buildStripeLineItems(pricing.specs, { resolveTaxRate: getOrCreateStripeTaxRate, texts });
  const config = input.checkoutConfig;
  const now = () => Math.floor(Date.now() / 1000);
  const lifetime = input.limited ? LIMITED_SESSION_SECONDS : config.expires_hours * 3600;
  if (salesMode(input.product) === 'managed') {
    const params: SessionParams = {
      managed_payments: { enabled: true },
      mode: 'payment',
      ui_mode: 'embedded_page',
      redirect_on_completion: 'always',
      return_url: input.returnUrl,
      locale: input.locale,
      customer_email: input.email || undefined,
      client_reference_id: input.userId || input.email || undefined,
      metadata,
      expires_at: now() + lifetime,
      payment_intent_data: { metadata: instanceMetadata },
      line_items: lineItems as SessionParams['line_items'],
    };
    return { params, metadata, lineItems };
  }
  const params: SessionParams = {
    mode: 'payment',
    ui_mode: input.uiMode,
    line_items: lineItems as SessionParams['line_items'],
    return_url: input.returnUrl,
    locale: input.locale,
    customer_email: input.email || undefined,
    client_reference_id: input.userId || input.email || undefined,
    metadata,
    automatic_tax: config.automatic_tax,
    // Only the completed embedded session carries the buyer's billing details.
    payment_intent_data: input.uiMode === 'elements'
      ? { metadata, receipt_email: input.email || undefined }
      : { metadata: instanceMetadata },
  };
  if (input.uiMode === 'elements') {
    if (config.tax_mode === 'stripe_tax') params.tax_id_collection = { enabled: true };
    applyProductPagePaymentMethods(params, input.paymentConfig, pricing.currency);
    if (input.event || input.limited) params.expires_at = now() + (input.event ? 1800 : LIMITED_SESSION_SECONDS);
  } else {
    Object.assign(params, {
      // Server-side verification after the redirect back to the seller's page.
      redirect_on_completion: 'always',
      expires_at: now() + lifetime,
      tax_id_collection: config.tax_id_collection,
      billing_address_collection: config.billing_address_collection,
    });
    if (config.paymentMethodMode === 'stripe_preset' && config.stripePresetId) params.payment_method_configuration = config.stripePresetId;
    else if (config.paymentMethodMode !== 'automatic') params.allowed_payment_method_types = [...config.payment_method_types] as PaymentMethodType[];
    applyTosConsent(params as Parameters<typeof applyTosConsent>[0], config);
  }
  applyAdaptivePricingOff(params, !!pricing.fx);
  return { params, metadata, lineItems };
}

/** The pending order saved under a Stripe session (also the next cart version of a W219 update). */
export function pendingCheckoutOrder(
  input: CheckoutOrderInput, pricing: CheckoutOrderPricing, metadata: Record<string, string>,
  session: Pick<Stripe.Checkout.Session, 'id' | 'livemode' | 'expires_at'>,
): OrderInsert {
  const stripeExpiry = input.event || input.uiMode === 'embedded_page' || salesMode(input.product) === 'managed';
  return {
    sales_mode: salesMode(input.product),
    payment_provider: 'stripe',
    livemode: session.livemode,
    coupon_id: input.coupon?.id ?? null,
    session_id: session.id,
    user_id: input.userId,
    product_id: input.product.id,
    customer_email: input.email || PENDING_GUEST_EMAIL,
    amount: pricing.totalMinor,
    currency: pricing.currency,
    ...(pricing.fx ? { fx: pricing.fx } : {}),
    stripe_payment_intent_id: null,
    status: 'pending',
    expires_at: stripeExpiry
      ? new Date(session.expires_at * 1000).toISOString()
      : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    metadata: {
      ...metadata,
      ...(input.renewal ? { sellf_renewal: { access_id: input.renewal.access_id, access_version: input.renewal.access_version } } : {}),
      ...(input.event ? { event_ip: input.event.ip } : {}),
      // Sale units of a converted order are counted by the price in the product currency (0: a chosen amount).
      ...(pricing.fx ? { fx_rounding: pricing.fxRounding, base_unit_price: input.customAmount === undefined ? input.unitPrice : 0 } : {}),
      // A checkout that holds at "Pay": paid without a hold after the limit, it waits for the seller.
      ...(input.holdsAtPay ? { checkout_holds: true } : {}),
      // Sale units of a converted order's add-ons: what each was sold at, in the product currency.
      ...(pricing.fx ? { base_bump_prices: Object.fromEntries(input.bumps.map(bump => [bump.product.id, bump.price])) } : {}),
      // Full bump list (not subject to Stripe's 500-char metadata limit)
      bump_product_ids_full: input.bumps.map(bump => bump.product.id),
    },
    custom_field_values: (input.customFieldValues ?? {}) as OrderInsert['custom_field_values'],
  };
}

/** Takes the limited code and units for a session that has no "Pay" step on our side (the embed). */
export type CheckoutOrderHold = (sessionId: string, expiresAt: number) => Promise<CheckoutOrderFailure | null>;

export type OpenedCheckoutOrder = { ok: true; clientSecret: string; sessionId: string; expiresAt: number; bindingToken: string; minimumApplied: boolean };

/**
 * Create the Stripe session and save its pending order. The pending row is where buyer details are stored before payment
 * and where abandoned carts are recovered from; when it cannot be saved the session is expired and no client secret leaves.
 */
export async function openCheckoutOrder(
  stripe: Stripe, dataClient: DataClient, input: CheckoutOrderInput, pricing: CheckoutOrderPricing,
  session: { params: SessionParams; metadata: Record<string, string> },
  beforePlacement?: (sessionId: string) => Promise<void>,
  afterPlacement?: CheckoutOrderHold,
): Promise<OpenedCheckoutOrder | CheckoutOrderFailure> {
  const checkoutSessionParams = session.params;
  const managed = salesMode(input.product) === 'managed';
  const unavailable = () => ({ ok: false as const, ...paymentModeError('MANAGED_SESSION_FAILED', input.locale) });
  let created: Stripe.Checkout.Session;
  try {
    created = await stripe.checkout.sessions.create(checkoutSessionParams);
  } catch (error) {
    if (!managed) throw error;
    const { type, code, param, message } = (error ?? {}) as Partial<Stripe.errors.StripeError>;
    console.error('[checkout-order] Managed session failed', { type, code, param, message });
    return unavailable();
  }
  if (!created.client_secret) {
    console.error('[checkout-order] Checkout Session missing client_secret', created.id);
    if (managed) return unavailable();
    return { ok: false, status: 500, error: 'Failed to initialize checkout session' };
  }
  const bindingToken = signCheckoutBinding({ stripeObjectId: created.id, userId: input.userId, productId: input.product.id,
    renewal: input.renewal && renewalRef(input.renewal) });
  let failure: { error?: string; status?: number; code?: string } | null = null;
  let refused: CheckoutOrderFailure | null = null;
  try {
    await beforePlacement?.(created.id);
    const placed = await placeOrder(dataClient, pendingCheckoutOrder(input, pricing, session.metadata, created), pricing.orderLines, input.claim);
    if (!placed.success) {
      failure = placed;
      refused = placed.refusal ?? null;
      throw new Error(placed.error);
    }
    refused = await afterPlacement?.(created.id, created.expires_at) ?? null;
    if (refused) throw new Error(refused.error);
  } catch (error) {
    console.error('[checkout-order] Failed to save pending order:', error instanceof Error ? error.message : error);
    await expireBoundCheckoutSession(stripe, dataClient, { clientSecret: created.client_secret, bindingToken });
    if (refused) return refused;
    if (managed) return unavailable();
    return { ok: false, status: failure?.status ?? 500, error: failure?.status ? failure.error! : 'Failed to initialize checkout session' };
  }
  return { ok: true, clientSecret: created.client_secret, sessionId: created.id, expiresAt: created.expires_at, bindingToken,
    minimumApplied: pricing.minimumApplied };
}

/** Price, refuse what Stripe cannot charge, create the session and save the order: the whole one-time checkout. */
export async function createCheckoutOrder(
  stripe: Stripe, dataClient: DataClient, input: CheckoutOrderInput, hold?: CheckoutOrderHold,
): Promise<OpenedCheckoutOrder | CheckoutOrderFailure> {
  const pricing = priceCheckoutOrder(input);
  if (!pricing.ok) return pricing;
  if (input.coupon && pricing.isFree) {
    return { ok: false, status: 400, error: 'This coupon covers the full price. Please use the standard checkout for free access.' };
  }
  if (isBelowMinimumCharge(pricing.totalMinor, pricing.currency)) {
    return { ok: false, status: 422, error: 'Product price is below the minimum charge', code: 'AMOUNT_BELOW_MINIMUM' };
  }
  return openCheckoutOrder(stripe, dataClient, input, pricing, await buildCheckoutSessionParams(input, pricing), undefined, hold);
}

/**
 * Order bumps offered with the product, priced from `order_bumps`; unknown or other-currency ids are ignored.
 * `offerDeadline` reads the buyer's signed countdown (@see bump-offer.ts); without it a counted price is not given.
 */
export async function loadCheckoutBumps(
  dataClient: DataClient, product: { id: string; currency: string }, requestedIds: string[],
  offerDeadline: (bumpId: string) => string | undefined = () => undefined,
): Promise<CheckoutOrderBump[]> {
  if (requestedIds.length === 0) return [];
  const { data: offered } = await dataClient.rpc('get_product_order_bumps', { product_id_param: product.id });
  const valid = new Map((offered ?? [])
    .filter(bump => requestedIds.includes(bump.bump_product_id) && bump.bump_currency === product.currency)
    .map(bump => [bump.bump_product_id, bump]));
  if (valid.size === 0) return [];
  const { data: products } = await dataClient.from('products').select('*').in('id', [...valid.keys()]);
  return (products ?? []).map(bump => {
    const offer = valid.get(bump.id)!;
    // SECURITY: the bump price comes from order_bumps, not the product's regular price.
    return { product: bump, ...chargedBumpPrice(offer, offerDeadline(offer.bump_id), offer.bump_id),
      orderBumpId: offer.bump_id, accessDuration: offer.bump_access_duration };
  });
}

/** `verify_coupon` (service client) for the order email; an invalid code is refused, never silently dropped. */
export async function verifyCheckoutCoupon(
  dataClient: DataClient, input: { code: string; productId: string; email: string | null; currency: string; sessionId?: string | null },
): Promise<{ ok: true; coupon: CheckoutOrderCoupon } | { ok: false; status: number; error: string; rejected: boolean }> {
  const { data, error } = await dataClient.rpc('verify_coupon', {
    code_param: normalizeCouponCode(input.code), product_id_param: input.productId,
    customer_email_param: input.email || undefined, currency_param: input.currency,
    // Only checked here; the session holds the code at "Pay". The buyer's own hold does not count against them.
    reserve_param: false, p_session_id: input.sessionId ?? undefined,
  });
  if (error) {
    console.error('Coupon verification error:', error);
    return { ok: false, status: 500, error: 'Failed to verify coupon. Please try again.', rejected: false };
  }
  const result = data as (CheckoutOrderCoupon & { valid: boolean; error?: string }) | null;
  if (!result?.valid) {
    return { ok: false, status: 400, error: COUPON_REJECTED_MESSAGE, rejected: true };
  }
  return { ok: true, coupon: { id: result.id, code: result.code, discount_type: result.discount_type, discount_value: result.discount_value,
    exclude_order_bumps: result.exclude_order_bumps, allowed_product_ids: result.allowed_product_ids || [] } };
}
