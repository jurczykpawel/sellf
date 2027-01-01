import { belowSellerMinimum } from '@/lib/payment/custom-amount';
import { requiresStandardCheckout } from '@/lib/checkout-modules/profile';
import { normalizePurchaseEmail } from '@/lib/checkout/normalize-email';
import { COUPON_REJECTED_CODE, COUPON_REJECTED_MESSAGE } from '@/lib/coupons/rejection-limit';
import { CHECKOUT_EXPIRED } from '@/lib/checkout/request-error';
import { holdCheckout, saleUnitsRefusal, SALE_UNITS_CODE } from '@/lib/checkout/holds';
import { getRateLimitIdentifier } from '@/lib/rate-limiting';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient, createPlatformClient } from '@/lib/supabase/admin';
import { getStripeServer } from '@/lib/stripe/server';
import { ProductValidationService, type ValidatedProduct } from '@/lib/services/product-validation';
import {
  CheckoutError,
  CheckoutErrorType,
  CheckoutSessionOptions,
  CreateCheckoutRequest,
} from '@/types/checkout';
import { validateCustomAmount } from '@/lib/payment/custom-amount';
import { STRIPE_CONFIG, CHECKOUT_ERRORS, HTTP_STATUS } from '@/lib/stripe/config';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';
import { resolveLocalSubscriptionTaxRateId } from '@/lib/stripe/tax-rate-manager';
import { getEffectiveUnitPrice } from '@/lib/services/omnibus';
import { normalizeBumpIds } from '@/lib/validations/product';
import { getOrCreateStripeCustomer } from '@/lib/stripe/customer';
import { buildSubscriptionSessionConfig } from '@/lib/stripe/subscription-checkout';
import { eligibleTrialDays } from '@/lib/subscriptions/trial';
import { getOrCreateStripePriceForProduct } from '@/lib/stripe/product-price';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';
import { isStripeAmountTooSmall } from '@/lib/payment/minimum-charge';
import { paymentModeProblem } from '@/lib/orders/payment-mode';
import { createCheckoutOrder, loadCheckoutBumps, verifyCheckoutCoupon } from '@/lib/orders/checkout-order';


/**
 * Professional checkout service with proper error handling and validation
 */
export class CheckoutService {
  private stripe!: Awaited<ReturnType<typeof getStripeServer>>;
  private validationService!: ProductValidationService;

  /**
   * Initialize the service (must be called before using other methods)
   */
  async initialize(): Promise<void> {
    this.validationService = new ProductValidationService(await createClient());
  }

  /**
   * Validate checkout request data
   */
  async validateRequest(request: CreateCheckoutRequest): Promise<void> {
    if (!request.productId) {
      throw new CheckoutError(
        CheckoutErrorType.VALIDATION_ERROR,
        CHECKOUT_ERRORS.PRODUCT_ID_REQUIRED,
        HTTP_STATUS.BAD_REQUEST
      );
    }

    // Enhanced email validation with disposable domain checking
    if (request.email) {
      const isValidEmail = await ProductValidationService.validateEmail(request.email);
      if (!isValidEmail) {
        throw new CheckoutError(
          CheckoutErrorType.VALIDATION_ERROR,
          'Invalid or disposable email address not allowed',
          HTTP_STATUS.BAD_REQUEST
        );
      }
    }
  }

  /**
   * Check rate limiting for checkout creation
   */
  async checkRateLimit(): Promise<void> {
    const platformClient = createPlatformClient();
    const { data: rateLimitOk, error } = await platformClient.rpc('check_rate_limit', {
      function_name_param: STRIPE_CONFIG.rate_limit.action_type,
      max_calls: STRIPE_CONFIG.rate_limit.max_requests,
      time_window_seconds: STRIPE_CONFIG.rate_limit.window_minutes * 60,
    });

    if (error || !rateLimitOk) {
      throw new CheckoutError(
        CheckoutErrorType.RATE_LIMIT_ERROR,
        CHECKOUT_ERRORS.RATE_LIMIT_EXCEEDED,
        HTTP_STATUS.TOO_MANY_REQUESTS
      );
    }
  }

  /**
   * Get and validate product for checkout (now uses ProductValidationService)
   */
  async getProduct(productId: string): Promise<ValidatedProduct> {
    try {
      return await this.validationService.validateProduct(productId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Product validation failed';
      
      if (message.includes('not found') || message.includes('inactive')) {
        throw new CheckoutError(
          CheckoutErrorType.PRODUCT_NOT_FOUND,
          CHECKOUT_ERRORS.PRODUCT_NOT_FOUND,
          HTTP_STATUS.NOT_FOUND
        );
      }
      
      if (message.includes('price')) {
        throw new CheckoutError(
          CheckoutErrorType.VALIDATION_ERROR,
          CHECKOUT_ERRORS.INVALID_PRICE,
          HTTP_STATUS.BAD_REQUEST
        );
      }
      
      console.error('[CheckoutService.getProduct] Error:', error)
      throw new CheckoutError(
        CheckoutErrorType.VALIDATION_ERROR,
        'Product validation failed',
        HTTP_STATUS.BAD_REQUEST
      );
    }
  }

  /**
   * Validate temporal availability of product (now uses ProductValidationService)
   */
  validateTemporalAvailability(product: ValidatedProduct): void {
    try {
      ProductValidationService.validateTemporalAvailability(product);
    } catch (error) {
      console.error('[CheckoutService.validateTemporalAvailability] Error:', error)
      throw new CheckoutError(
        CheckoutErrorType.PRODUCT_UNAVAILABLE,
        'Product is not currently available for purchase',
        HTTP_STATUS.BAD_REQUEST
      );
    }
  }

    /**
   * Check if user already has access to prevent duplicate purchases (now uses ProductValidationService)
   */
  async checkExistingAccess(userId: string, productId: string): Promise<void> {
    const userAccess = await this.validationService.checkUserAccess(userId, productId);
    
    if (userAccess.hasAccess) {
      throw new CheckoutError(
        CheckoutErrorType.DUPLICATE_ACCESS,
        CHECKOUT_ERRORS.DUPLICATE_ACCESS,
        HTTP_STATUS.BAD_REQUEST
      );
    }
  }

  /**
   * Create Stripe checkout session
   */
  async createStripeSession(options: CheckoutSessionOptions, couponCode?: string): Promise<{ clientSecret: string; sessionId: string; minimumApplied?: boolean; trialDays?: number | null }> {
    options = { ...options, email: options.email ? normalizePurchaseEmail(options.email) : options.email };
    const { product } = options;
    const charged = options.customAmount || (product.product_type === 'subscription'
      ? product.recurring_price ?? product.price : getEffectiveUnitPrice(product));
    const lowPrice = belowSellerMinimum(charged, product);
    if (lowPrice) throw new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, lowPrice, HTTP_STATUS.BAD_REQUEST);
    const db = createAdminClient();
    const checkoutConfig = await getCheckoutConfig();
    const problem = await paymentModeProblem(db, product, {
      entry: 'embed', bumps: options.bumps, customAmount: options.customAmount, locale: options.locale ?? 'auto',
      collectTerms: checkoutConfig.collect_terms_of_service, taxMode: checkoutConfig.tax_mode,
    });
    if (problem) throw new CheckoutError(problem.status === 422 ? CheckoutErrorType.VALIDATION_ERROR : CheckoutErrorType.STRIPE_ERROR,
      problem.error, problem.status, problem.code);
    if ([options.product, ...(options.bumps ?? []).map(bump => bump.product)]
      .some(item => requiresStandardCheckout((item as typeof options.product).checkout_profile, item as typeof options.product))) {
      throw new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, 'This product requires the standard checkout. Open the product page to continue.', 422, 'STANDARD_CHECKOUT_REQUIRED');
    }
    try {
      this.stripe ??= await getStripeServer();
      // Service client: anonymous visitors (embed) must not share the database's single anonymous
      // rate-limit bucket; callers throttle at the application layer.
      if (couponCode) {
        const verified = await verifyCheckoutCoupon(db, {
          code: couponCode, productId: product.id, email: options.email || null, currency: product.currency,
        });
        if (!verified.ok) {
          // Don't silently ignore an invalid coupon: the buyer expects a discount.
          throw new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, verified.error, verified.status,
            verified.rejected ? COUPON_REJECTED_CODE : undefined);
        }
        options.coupon = verified.coupon;
      }

      // Validate custom amount for Pay What You Want
      if (options.customAmount !== undefined) {
        const v = validateCustomAmount(options.customAmount, product);
        if (!v.ok) {
          throw new CheckoutError(
            CheckoutErrorType.VALIDATION_ERROR,
            v.error,
            HTTP_STATUS.BAD_REQUEST
          );
        }
      }

      // Subscription products bypass bumps / coupons / PWYW (MVP scope).
      if (options.product.product_type === 'subscription') {
        return await this.createSubscriptionStripeSession(options, checkoutConfig);
      }

      // One-time: the shared pricing and order placement (Q), same as the product page.
      const { customAmount } = options;
      const isPwyw = customAmount !== undefined && customAmount > 0;
      // The active sale price (Omnibus) when running, else the regular price; the coupon applies on top.
      let unitPrice = getEffectiveUnitPrice(product);
      // A limited code or sale: checked before pricing, held for the session once it exists.
      const hold = (sessionId: string | null, expiresAt: number | null, source: string | null) => holdCheckout(db, {
        sessionId, expiresAt, source, productId: product.id, couponId: options.coupon?.id ?? null, quantity: 1,
        unitPrice: isPwyw ? customAmount : unitPrice, currency: product.currency, email: options.email || null,
      });
      const onLimitedSale = product.sale_quantity_limit != null && !isPwyw && unitPrice === product.sale_price;
      let limited = false;
      if (options.coupon || onLimitedSale) {
        let check = await hold(null, null, null);
        if (!check.ok && check.reason === 'sale') {
          unitPrice = product.price;
          check = await hold(null, null, null);
        }
        if (!check.ok) throw new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, COUPON_REJECTED_MESSAGE, HTTP_STATUS.BAD_REQUEST, COUPON_REJECTED_CODE);
        limited = check.limited;
      }
      const order = await createCheckoutOrder(this.stripe, db, {
        uiMode: 'embedded_page',
        product: options.product,
        unitPrice,
        limited,
        quantity: 1,
        customAmount: isPwyw ? customAmount : undefined,
        bumps: options.bumps ?? [],
        coupon: options.coupon ?? null,
        email: options.email?.trim() || null,
        userId: options.userId ?? null,
        locale: options.locale ?? 'auto',
        returnUrl: options.returnUrl,
        attributionRef: options.attributionRef,
        metadata: {
          product_slug: options.product.slug,
          ...(options.embedSessionId ? { embed_session_id: options.embedSessionId } : {}),
        },
        checkoutConfig,
        paymentConfig: null,
      }, limited ? async (sessionId, expiresAt) => {
        // The embed has no "Pay" step on our side: the session holds from the start.
        const held = await hold(sessionId, expiresAt, await getRateLimitIdentifier());
        if (held.ok) return null;
        if (held.reason === 'closed') return { ok: false, status: 409, ...CHECKOUT_EXPIRED };
        return held.reason === 'sale'
          ? { ok: false, status: 409, error: saleUnitsRefusal(held.left ?? 0).error, code: SALE_UNITS_CODE }
          : { ok: false, status: HTTP_STATUS.BAD_REQUEST, error: COUPON_REJECTED_MESSAGE, code: COUPON_REJECTED_CODE };
      } : undefined);
      if (!order.ok) {
        throw new CheckoutError(
          order.status >= 500 ? CheckoutErrorType.STRIPE_ERROR : CheckoutErrorType.VALIDATION_ERROR,
          order.status >= 500 && !order.code ? 'Failed to create checkout session. Please try again or contact support.' : order.error,
          order.status,
          order.code,
        );
      }
      return {
        clientSecret: order.clientSecret,
        sessionId: order.sessionId,
        minimumApplied: order.minimumApplied,
      };
    } catch (error) {
      if (error instanceof CheckoutError) {
        throw error;
      }
      if (isStripeAmountTooSmall(error)) {
        throw new CheckoutError(CheckoutErrorType.VALIDATION_ERROR, 'Product price is below the minimum charge', 422, 'AMOUNT_BELOW_MINIMUM');
      }
      
      // Log the actual Stripe error for debugging
      console.error('Stripe session creation error:', error);

      throw new CheckoutError(
        CheckoutErrorType.STRIPE_ERROR,
        'Failed to create checkout session. Please try again or contact support.',
        HTTP_STATUS.INTERNAL_SERVER_ERROR
      );
    }
  }

  /**
   * Subscription-mode checkout session. MVP scope: no bumps / coupons / PWYW.
   * @see buildSubscriptionSessionConfig
   */
  private async createSubscriptionStripeSession(
    options: CheckoutSessionOptions, checkoutConfig: Awaited<ReturnType<typeof getCheckoutConfig>>,
  ): Promise<{ clientSecret: string; sessionId: string; trialDays: number | null }> {
    const { product, returnUrl, email, userId } = options;
    const customerEmail = email?.trim();
    if (!customerEmail) {
      throw new CheckoutError(
        CheckoutErrorType.VALIDATION_ERROR,
        'Email is required for subscription checkout',
        HTTP_STATUS.BAD_REQUEST
      );
    }

    const customerId = await getOrCreateStripeCustomer({ email: customerEmail, userId }, this.stripe);

    // Manual VAT rate for local mode only; skipped for stripe_tax and VAT-exempt products.
    const taxRateId = await resolveLocalSubscriptionTaxRateId({
      taxMode: checkoutConfig.tax_mode,
      vatRate: product.vat_rate,
      priceIncludesVat: product.price_includes_vat,
      vatExempt: product.vat_exempt,
    });

    // durable Stripe Price binding (created lazily, persisted on
    // products.stripe_price_id). Webhook handlers verify sub.items.data[0].price.id
    // against this id to prove product identity.
    const trialDays = await eligibleTrialDays(product, { userId, email: customerEmail, stripeCustomerId: customerId });
    const stripePriceId = await getOrCreateStripePriceForProduct(this.stripe, product);

    const sessionConfig = buildSubscriptionSessionConfig({
      product: { ...product, trial_days: trialDays },
      customerId,
      stripePriceId,
      returnUrl,
      email: customerEmail,
      userId,
      checkoutConfig,
      taxRateId,
      attributionRef: options.attributionRef,
      locale: options.locale,
      instanceId: await getStripeInstanceId(),
    });

    const session = await this.stripe.checkout.sessions.create({ ...sessionConfig, locale: options.locale ?? 'auto' });

    if (!session.client_secret) {
      throw new CheckoutError(
        CheckoutErrorType.STRIPE_ERROR,
        CHECKOUT_ERRORS.STRIPE_SESSION_FAILED,
        HTTP_STATUS.INTERNAL_SERVER_ERROR
      );
    }
    return {
      clientSecret: session.client_secret,
      sessionId: session.id,
      trialDays,
    };
  }

  /**
   * Complete checkout flow - main orchestration method
   */
  async createCheckoutSession(
    request: CreateCheckoutRequest,
    returnUrl: string,
    userId?: string,
    options?: Pick<CheckoutSessionOptions, 'embedSessionId' | 'locale' | 'attributionRef'>
  ): Promise<{ clientSecret: string; sessionId: string; minimumApplied?: boolean; trialDays?: number | null }> {
    // Initialize service
    await this.initialize();

    // Validate request
    await this.validateRequest(request);

    // Rate limiting check
    await this.checkRateLimit();

    // Get and validate product
    const product = await this.getProduct(request.productId);
    this.validateTemporalAvailability(product);

    // Check existing access for logged-in users
    if (userId && !product.allow_repeat_purchase) {
      await this.checkExistingAccess(userId, product.id);
    }

    // Handle order bumps (supports multiple)
    // Normalize + validate bump IDs (supports legacy single bumpProductId)
    const { validIds: validBumpIds } = normalizeBumpIds({
      bumpProductId: request.bumpProductId,
      bumpProductIds: request.bumpProductIds,
    });

    // SECURITY: Cap bump IDs count at application level to prevent DoS via hundreds of
    // validation queries. DB function also limits to 20, but this avoids the round-trips.
    const MAX_BUMP_IDS = 20;
    if (validBumpIds.length > MAX_BUMP_IDS) {
      throw new CheckoutError(
        CheckoutErrorType.VALIDATION_ERROR,
        `Too many bump products (maximum ${MAX_BUMP_IDS})`,
        HTTP_STATUS.BAD_REQUEST
      );
    }

    // SECURITY: only bumps offered with this product, priced from order_bumps (shared with the product page).
    const bumps = await loadCheckoutBumps(createAdminClient(), product, validBumpIds);

    // Create Stripe session
    return await this.createStripeSession({
      product,
      bumps,
      email: request.email,
      userId,
      returnUrl,
      embedSessionId: options?.embedSessionId,
      attributionRef: options?.attributionRef,
      locale: options?.locale,
      customAmount: request.customAmount,
    }, request.couponCode);
  }
}
