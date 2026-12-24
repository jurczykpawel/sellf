import { NextRequest, NextResponse } from 'next/server';
import { validateOrderFieldValues } from '@/lib/license-keys/order-field-values';
import Stripe from 'stripe';
import { normalizeCouponCode } from '@/lib/coupons/normalize-code';
import { resolveEventCheckout } from '@/lib/events/checkout';
import { getClientIp, rateLimitSource } from '@/lib/security/client-ip';
import { holdCheckout, saleUnitsRefusal, LIMITED_SESSION_SECONDS } from '@/lib/checkout/holds';
import { COUPON_REJECTED_MESSAGE, couponBudgetSpent, recordRejectedCouponAttempt } from '@/lib/coupons/rejection-limit';
import { COUPON_RATE_WINDOW_SECONDS, rateLimitedResponse } from '@/lib/api/rate-limited-response';
import { storedCheckoutProfileSchema } from '@/lib/checkout-modules/profile';
import { valueSchema as quantitySchema } from '@/lib/checkout-modules/quantity';
import { buildCheckoutReturnUrl } from '@/lib/checkout/return-url';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limiting';
import { calculatePricing, toStripeCents } from '@/hooks/usePricing';
import { getEffectiveUnitPrice } from '@/lib/services/omnibus';
import { minimumChargeAmount, toMinorUnits } from '@/lib/currency/minor-units';
import { eligibleTrialDays } from '@/lib/subscriptions/trial';
import { belowSellerMinimum, validateCustomAmount } from '@/lib/payment/custom-amount';
import { getStripeServer } from '@/lib/stripe/server';
import { expireBoundCheckoutSession } from '@/lib/stripe/checkout-expiration';
import { findReusableCheckoutSession, updateCheckoutSessionCart } from '@/lib/stripe/checkout-session-update';
import { CHECKOUT_UPDATE_IN_PROGRESS } from '@/lib/checkout/request-error';
import { isStripeTaxNotConfiguredError } from '@/lib/stripe/tax-errors';
import { getEnabledPaymentMethodsForCurrency } from '@/lib/utils/payment-method-helpers';
import { isSafeRedirectUrl } from '@/lib/validations/redirect';
import { normalizeBumpIds, validateUUID } from '@/lib/validations/product';
import {
  validateCustomFieldDefinitions,
} from '@/lib/validations/custom-checkout-fields';
import {
  ProductValidationService,
  type BillingInterval,
  type ValidatedProduct,
} from '@/lib/services/product-validation';
import type { PaymentMethodConfig } from '@/types/payment-config';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';
import { getOrCreateStripeCustomer } from '@/lib/stripe/customer';
import { getOrCreateStripeTaxRate, resolveLocalSubscriptionTaxRateId } from '@/lib/stripe/tax-rate-manager';
import { buildCheckoutLineSpecs, buildOrderSnapshotLines, buildStripeLineItems } from '@/lib/services/checkout-line-items';
import { getOrCreateStripePriceForProduct } from '@/lib/stripe/product-price';
import { buildSubscriptionSessionConfig } from '@/lib/stripe/subscription-checkout';
import { createSubscriptionWithDynamicPrice } from '@/lib/stripe/subscription-dynamic-price';
import { ensureStripeProduct } from '@/lib/stripe/ensure-product';
import { getStripeInstanceId, STRIPE_INSTANCE_METADATA_KEY } from '@/lib/stripe/instance-marker';
import { getCanonicalOrigin } from '@/lib/utils/canonical-url';
import { boundCheckoutSessionId, signCheckoutBinding } from '@/lib/security/checkout-binding';
import { canRenewExpiredLicenseWithActiveAccess } from '@/lib/license-keys/renewal';
import { findIssuedLicense } from '@/lib/license-keys/lookup';
import { grantFreeProductAccess } from '@/lib/services/free-product-access';
import { maintenanceErrorBody } from '@/lib/maintenance/guard';
import { beginPendingOrderUpdate, finishPendingOrderUpdate, placeOrder } from '@/lib/orders/place-order';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { ATTRIBUTION_REF_KEY, attributionRequestContext, recordFreeAttribution, storeCheckoutAttribution } from '@/lib/attribution/store';
import { orderDeviceMetadata } from '@/lib/auth/magic-link/device-binding';
import { isBelowMinimumCharge } from '@/lib/currency/minor-units';
import { isStripeAmountTooSmall } from '@/lib/payment/minimum-charge';
import { sanitizeMetadataField } from '@/lib/stripe/security';
import { isOwnPageWrite } from '@/lib/security/session-write-guard';

const OWNED_PRODUCT_FREE_COUPON_ERROR = 'This coupon cannot be used for a product you already have access to';

function extractStripeObjectId(clientSecret: string): string | null {
  return clientSecret.split('_secret_')[0] || null;
}

type CheckoutSessionCreateParams = NonNullable<Parameters<Stripe['checkout']['sessions']['create']>[0]>;
type CheckoutPaymentMethodType = NonNullable<CheckoutSessionCreateParams['allowed_payment_method_types']>[number];

function stripeMetadataValue(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

export async function POST(request: NextRequest) {
  // The session cookie authorises this request, so only the shop's own pages may send it.
  if (!isOwnPageWrite(request)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    // Rate limiting: 60 requests per 5 minutes (allows PWYW price changes + form retries)
    const rateLimitOk = await checkRateLimit('create_payment_intent', 60, 5, user?.id);
    if (!rateLimitOk) {
      return NextResponse.json(
        { error: 'Too many payment attempts. Please try again later.' },
        { status: 429 }
      );
    }

    const body = await readJsonBody<any>(request);
    const {
      productId,
      sessionId: eventSessionId,
      clientSecret,
      bindingToken: previousBindingToken,
      ownSession,
      expireOnly,
      email,
      firstName,
      lastName,
      termsAccepted,
      bumpProductId,     // Legacy: single bump ID
      bumpProductIds,    // New: array of bump IDs
      couponCode,
      needsInvoice,
      nip,
      companyName,
      address,
      city,
      postalCode,
      country,
      successUrl,
      locale,
      quantity = 1,
      customAmount,  // Pay What You Want
      saleSoldOut,   // The buyer accepts the regular price after the sale units ran out
      customFieldValues, // Phase 3a: buyer-typed values for product.custom_checkout_fields
      repurchase: rawRepurchase,
      attribution, // Purchase source collected by the checkout page (untrusted labels; normalized server-side)
    } = body;
    // One reference per checkout attempt links the order to its source (@see lib/attribution/store.ts).
    const attributionRef = crypto.randomUUID();
    const attributionCtx = await attributionRequestContext(request.headers);
    const explicitRepurchase = rawRepurchase === true;
    const checkoutLocale = locale === 'pl' ? 'pl' : 'en';

    // Normalize + validate bump IDs (supports legacy single bumpProductId)
    const { validIds: requestedBumpIds, invalidIds } = normalizeBumpIds({ bumpProductId, bumpProductIds });

    if (!productId) {
      return NextResponse.json(
        { error: 'Product ID is required' },
        { status: 400 }
      );
    }

    // Validate productId is a valid UUID
    if (!validateUUID(productId).isValid) {
      return NextResponse.json(
        { error: 'Invalid product ID format' },
        { status: 400 }
      );
    }

    // Validate successUrl to prevent open redirects
    if (successUrl && !isSafeRedirectUrl(successUrl)) {
      return NextResponse.json(
        { error: 'Invalid success URL' },
        { status: 400 }
      );
    }

    // Reject request if any bump IDs have invalid UUID format
    if (invalidIds.length > 0) {
      return NextResponse.json(
        { error: 'Invalid bump product ID format' },
        { status: 400 }
      );
    }

    // SECURITY: Cap bump IDs count at application level to prevent DoS via hundreds of
    // validation queries. DB function also limits to 20, but this avoids the round-trips.
    const MAX_BUMP_IDS = 20;
    if (requestedBumpIds.length > MAX_BUMP_IDS) {
      return NextResponse.json(
        { error: `Too many bump products (maximum ${MAX_BUMP_IDS})` },
        { status: 400 }
      );
    }

    // Signed-in buyers always check out as their account email (coupon rules,
    // per-user limits and the Stripe customer are keyed on it). Guests use the
    // form email; without one Stripe collects it via billing details.
    const finalEmail = user ? user.email || null : email || null;

    // Validate email format + disposable domain check (consistent with checkout.ts)
    if (finalEmail) {
      const isValidEmail = await ProductValidationService.validateEmail(finalEmail);
      if (!isValidEmail) {
        return NextResponse.json(
          { error: 'Invalid or disposable email address not allowed' },
          { status: 400 }
        );
      }
    }

    const dataClient = createAdminClient();

    // The buyer's previous session is closed only when it cannot be updated for the new cart
    // (W219): released once, right before another session is created or access is granted.
    const hasPreviousSession = (typeof clientSecret === 'string' && clientSecret.startsWith('cs_')) || expireOnly === true;
    let previousReleased = !hasPreviousSession;
    const releasePreviousSession = async (): Promise<NextResponse | null> => {
      if (previousReleased) return null;
      const stripe = await getStripeServer();
      if (!stripe) {
        return NextResponse.json({ error: 'Payment system not configured' }, { status: 503 });
      }
      const expiration = await expireBoundCheckoutSession(stripe, dataClient, {
        clientSecret,
        bindingToken: previousBindingToken,
      });
      if (!expiration.success) {
        return NextResponse.json({ error: expiration.error }, { status: expiration.status ?? 503 });
      }
      previousReleased = true;
      return null;
    };
    if (expireOnly === true) return (await releasePreviousSession()) ?? NextResponse.json({ success: true });

    // 1. Fetch product
    const { data: product, error: productError } = await dataClient
      .from('products')
      .select('*')
      .eq('id', productId)
      .eq('is_active', true)
      .single();

    if (productError || !product) {
      return NextResponse.json(
        { error: 'Product not found or inactive' },
        { status: 404 }
      );
    }

    const profile = product.checkout_profile == null ? null : storedCheckoutProfileSchema.safeParse(product.checkout_profile);
    if (profile && !profile.success) {
      return NextResponse.json({ error: 'Invalid checkout configuration' }, { status: 500 });
    }
    const quantityConfig = profile?.success ? profile.data.modules.find(module => module.id === 'quantity') : undefined;
    const quantityValid = quantityConfig
      ? quantitySchema(quantityConfig, { locale: checkoutLocale, quantity: 1, currency: product.currency }).safeParse(quantity).success
      : quantity === 1;
    if (!quantityValid || (product.issue_license_on_purchase && quantity !== 1)) {
      return NextResponse.json({ error: 'Invalid order quantity' }, { status: 400 });
    }

    const eventIp = rateLimitSource(getClientIp(request));
    // The buyer's own session behind this checkout: what it holds is free for them.
    // A page that came back names a session it closed: recognised as their own, never continued.
    const ownSessionId = boundCheckoutSessionId(clientSecret ?? ownSession?.clientSecret,
      previousBindingToken ?? ownSession?.bindingToken, { userId: user?.id ?? null, productId });
    const eventCheckout = product.event_mode ? await resolveEventCheckout(dataClient, {
      productId, sessionId: eventSessionId, email: finalEmail, ip: eventIp, quantity,
      replacing: ownSessionId,
    }) : null;
    if (eventCheckout && !eventCheckout.success) {
      return NextResponse.json({ error: eventCheckout.error }, { status: eventCheckout.status });
    }

    // Sale window applies to every product type; an open checkout tab must not outlive it.
    try {
      ProductValidationService.validateTemporalAvailability(product as unknown as ValidatedProduct);
    } catch {
      return NextResponse.json({ error: 'Product not available for purchase' }, { status: 404 });
    }

    // 1a. Validate custom checkout fields against the product's definitions.
    // Defense in depth: client also validates, but server is the source of truth.
    const productCustomFieldDefs = validateCustomFieldDefinitions(
      product.custom_checkout_fields ?? [],
    );
    if (!productCustomFieldDefs.ok) {
      console.error(
        '[create-payment-intent] product %s has invalid custom_checkout_fields shape:',
        productId,
        productCustomFieldDefs.errors,
      );
      return NextResponse.json(
        { error: 'Product checkout configuration is invalid' },
        { status: 500 },
      );
    }
    // Mount-time POST: buyer may not have filled required fields yet — relax
    // the "required" check so the pending payment_transactions row can be
    // created. Final required check happens at /api/update-payment-metadata
    // (submit-time) before checkout.confirm().
    const customFieldValuesResult = validateOrderFieldValues(
      productCustomFieldDefs.value,
      customFieldValues ?? {},
      { requireAll: false },
    );
    if (!customFieldValuesResult.ok) {
      return NextResponse.json(
        { error: 'Invalid custom field values', details: customFieldValuesResult.errors },
        { status: 400 },
      );
    }
    const validatedCustomFieldValues = customFieldValuesResult.values;

    let canRenewLicense = false;
    let canRepurchaseTipJar = false;
    let hasActiveAccess = false;

    // 2. Check if user already has non-expired access.
    // Expired access is allowed to re-purchase — check access_expires_at.
    if (user) {
      const { data: existingAccess } = await dataClient
        .from('user_product_access')
        .select('access_expires_at')
        .eq('user_id', user.id)
        .eq('product_id', productId)
        .maybeSingle();

      if (existingAccess) {
        const expiresAt = existingAccess.access_expires_at
          ? new Date(existingAccess.access_expires_at)
          : null;
        const isExpired = expiresAt !== null && expiresAt < new Date();
        if (!isExpired) {
          hasActiveAccess = true;
          const latestLicense = await findIssuedLicense(dataClient, productId, user, 'expires_at');
          canRenewLicense = canRenewExpiredLicenseWithActiveAccess({
            renewLicense: explicitRepurchase,
            productIssuesLicense: product.issue_license_on_purchase === true && product.product_type !== 'subscription',
            licenseExpiresAt: latestLicense?.expires_at,
          });
          canRepurchaseTipJar = explicitRepurchase && product.checkout_template === 'tip-jar';

          if (!product.allow_repeat_purchase && !canRenewLicense && !canRepurchaseTipJar) {
            return NextResponse.json(
              { error: 'You already have access to this product' },
              { status: 400 }
            );
          }
        }
      }
    }

    if (product.product_type === 'subscription') {
      const released = await releasePreviousSession();
      if (released) return released;
      const subscriptionProduct: ValidatedProduct = {
        id: product.id,
        slug: product.slug,
        name: product.name,
        description: product.description,
        price: product.price,
        currency: product.currency,
        is_active: product.is_active,
        available_from: product.available_from,
        available_until: product.available_until,
        auto_grant_duration_days: product.auto_grant_duration_days,
        allow_custom_price: product.allow_custom_price,
        custom_price_min: product.custom_price_min ?? undefined,
        vat_rate: product.vat_rate,
        price_includes_vat: product.price_includes_vat,
        vat_exempt: product.vat_exempt,
        vat_exempt_note: product.vat_exempt_note,
        product_type: 'subscription',
        billing_interval: product.billing_interval as BillingInterval | null,
        billing_interval_count: product.billing_interval_count,
        recurring_price: product.recurring_price,
        trial_days: product.trial_days,
        stripe_price_id: product.stripe_price_id,
      };

      // PWYW subscriptions (subscription product + allow_custom_price=true)
      // skip the fixed Checkout Session path and use stripe.subscriptions.create
      // with dynamic price_data, so the buyer can pick their monthly amount
      // and we don't accumulate one Stripe Price per donation level. Coupons
      // + bumps + custom amount remain incompatible with the fixed flow.
      const isPwywSubscription =
        subscriptionProduct.allow_custom_price === true && customAmount !== undefined;

      const lowRecurring = customAmount === undefined
        ? belowSellerMinimum(product.recurring_price ?? product.price, product) : null;
      if (lowRecurring) return NextResponse.json({ error: lowRecurring }, { status: 400 });

      if (!isPwywSubscription && (requestedBumpIds.length > 0 || couponCode || customAmount !== undefined)) {
        return NextResponse.json(
          { error: 'Coupons, custom amounts, and order bumps are not supported for subscription checkout' },
          { status: 400 }
        );
      }

      const stripe = await getStripeServer();
      if (!stripe) {
        return NextResponse.json(
          { error: 'Payment system not configured. Please configure Stripe in admin settings.' },
          { status: 503 }
        );
      }

      if (isPwywSubscription) {
        const v = validateCustomAmount(customAmount, product);
        if (!v.ok) {
          return NextResponse.json({ error: v.error }, { status: 400 });
        }
        // The seller's minimum may sit below the smallest amount Stripe charges.
        const smallest = minimumChargeAmount(product.currency);
        if (toMinorUnits(customAmount as number, product.currency) < toMinorUnits(smallest, product.currency)) {
          return NextResponse.json({ error: `Amount must be at least ${smallest} ${product.currency}`, code: 'AMOUNT_BELOW_MINIMUM' }, { status: 400 });
        }
        if (!finalEmail) {
          return NextResponse.json(
            { error: 'Email is required for recurring support' },
            { status: 400 },
          );
        }
        if (!user) {
          const { maxRequests, windowMinutes, actionType } = RATE_LIMITS.GUEST_SUBSCRIPTION;
          if (!await checkRateLimit(actionType, maxRequests, windowMinutes)) {
            return NextResponse.json({ error: 'Too many payment attempts. Please try again later.' }, { status: 429 });
          }
        }
      }

      const checkoutConfig = await getCheckoutConfig();
      const customerId = finalEmail
        ? await getOrCreateStripeCustomer({
            email: finalEmail,
            userId: user?.id,
          }, stripe)
        : undefined;

      // Manual VAT rate for local mode only; skipped for stripe_tax and VAT-exempt products.
      const taxRateId = await resolveLocalSubscriptionTaxRateId({
        taxMode: checkoutConfig.tax_mode,
        vatRate: subscriptionProduct.vat_rate,
        priceIncludesVat: subscriptionProduct.price_includes_vat,
        vatExempt: subscriptionProduct.vat_exempt,
      });

      if (isPwywSubscription) {
        const stripeProductId = await ensureStripeProduct({
          stripe,
          dataClient,
          product: {
            id: product.id,
            name: product.name,
            stripe_product_id: (product as { stripe_product_id?: string | null }).stripe_product_id ?? null,
          },
        });
        const { clientSecret, subscriptionId } = await createSubscriptionWithDynamicPrice({
          stripe,
          amount: customAmount as number,
          currency: subscriptionProduct.currency,
          customer: customerId!,
          stripeProductId,
          productId: subscriptionProduct.id,
          productSlug: subscriptionProduct.slug,
          userId: user?.id,
          interval: (subscriptionProduct.billing_interval ?? 'month') as 'day' | 'week' | 'month' | 'year',
          intervalCount: subscriptionProduct.billing_interval_count ?? 1,
          taxRateId,
          automaticTax: checkoutConfig.automatic_tax,
          priceIncludesVat: subscriptionProduct.price_includes_vat,
          instanceId: await getStripeInstanceId(),
        });
        await stripe.subscriptions.update(subscriptionId, { metadata: { locale: checkoutLocale } });
        const stripeObjectId = extractStripeObjectId(clientSecret);
        await storeCheckoutAttribution(dataClient, [subscriptionId, stripeObjectId], attribution, attributionCtx);
        if (stripeObjectId?.startsWith('pi_')) {
          await stripe.paymentIntents.update(stripeObjectId, {
            metadata: {
              locale: checkoutLocale, product_id: subscriptionProduct.id, product_type: 'subscription',
              subscription_id: subscriptionId, ...(user?.id ? { user_id: user.id } : {}),
              ...orderDeviceMetadata(request),
              [STRIPE_INSTANCE_METADATA_KEY]: await getStripeInstanceId(),
            },
          });
        }
        const bindingToken = stripeObjectId
          ? signCheckoutBinding({
              stripeObjectId,
              userId: user?.id ?? null,
              productId: subscriptionProduct.id,
            })
          : null;
        return NextResponse.json({ clientSecret, subscriptionId, bindingToken });
      }

      const trialDays = await eligibleTrialDays(subscriptionProduct, { userId: user?.id, email: finalEmail, stripeCustomerId: customerId });
      subscriptionProduct.trial_days = trialDays;
      const stripePriceId = await getOrCreateStripePriceForProduct(stripe, subscriptionProduct);
      const returnUrl = buildCheckoutReturnUrl({ origin: getCanonicalOrigin(request), productId: subscriptionProduct.id, productSlug: subscriptionProduct.slug, locale: checkoutLocale, successUrl });
      const subscriptionSessionParams = buildSubscriptionSessionConfig({
        product: subscriptionProduct,
        customerId,
        stripePriceId,
        returnUrl,
        locale: checkoutLocale,
        email: finalEmail,
        userId: user?.id,
        checkoutConfig,
        taxRateId,
        uiMode: 'elements',
        attributionRef,
        instanceId: await getStripeInstanceId(),
      }) as CheckoutSessionCreateParams;
      subscriptionSessionParams.metadata = { ...subscriptionSessionParams.metadata, ...orderDeviceMetadata(request) };

      const checkoutSession = await stripe.checkout.sessions.create(subscriptionSessionParams);
      await storeCheckoutAttribution(dataClient, [attributionRef, checkoutSession.id], attribution, attributionCtx);
      if (!checkoutSession.client_secret) {
        console.error('[create-payment-intent] Subscription Checkout Session missing client_secret', checkoutSession.id);
        return NextResponse.json(
          { error: 'Failed to initialize checkout session' },
          { status: 500 }
        );
      }

      return NextResponse.json({
        clientSecret: checkoutSession.client_secret,
        checkoutSessionId: checkoutSession.id,
        trialDays,
      expiresInSeconds: Math.max(0, checkoutSession.expires_at - Math.floor(Date.now() / 1000)),
        bindingToken: signCheckoutBinding({
          stripeObjectId: checkoutSession.id,
          userId: user?.id ?? null,
          productId: subscriptionProduct.id,
        }),
      });
    }

    if (clientSecret && (typeof clientSecret !== 'string' || !clientSecret.startsWith('cs_'))) {
      return NextResponse.json({ error: 'Invalid checkout session format' }, { status: 400 });
    }

    // 3. Validate PWYW (Pay What You Want) custom pricing
    if (customAmount !== undefined) {
      const v = validateCustomAmount(customAmount, product);
      if (!v.ok) {
        return NextResponse.json({ error: v.error }, { status: 400 });
      }
    }

    // Without a chosen amount the listed price is charged, and it must reach the seller's minimum too.
    const lowPrice = product.event_mode ? null : belowSellerMinimum(customAmount ?? getEffectiveUnitPrice(product), product);
    if (lowPrice) return NextResponse.json({ error: lowPrice }, { status: 400 });

    // 4. Fetch and validate bump products (supports multiple)
    // SECURITY: Must validate that each bumpProductId is a valid order bump for this product
    type ProductRow = typeof product;
    interface ValidatedBump { product: ProductRow; bumpPrice: number }
    const validatedBumps: ValidatedBump[] = [];
    const orderBumpIds: Record<string, string> = {};
    const accessOverrides: Record<string, number | null> = {};

    if (requestedBumpIds.length > 0) {
      // Use the same RPC function that frontend uses to get valid bumps
      const { data: validBumps } = await dataClient.rpc('get_product_order_bumps', {
        product_id_param: productId,
      });

      // Build map of valid bump IDs → prices (batch-friendly, avoids N+1 SELECTs)
      const validBumpMap = new Map<string, number>();
      for (const reqBumpId of requestedBumpIds) {
        const validBump = validBumps?.find((b: { bump_product_id: string; bump_currency: string; bump_price: number }) => b.bump_product_id === reqBumpId);
        if (validBump && validBump.bump_currency === product.currency) {
          // SECURITY: Use the bump_price from order_bumps, not the product's regular price
          validBumpMap.set(reqBumpId, validBump.bump_price);
          orderBumpIds[reqBumpId] = validBump.bump_id;
          accessOverrides[reqBumpId] = validBump.bump_access_duration;
        }
        // Invalid bump IDs are silently ignored
      }

      if (validBumpMap.size > 0) {
        const validBumpIds = Array.from(validBumpMap.keys());
        const { data: bumpProducts } = await dataClient
          .from('products')
          .select('*')
          .in('id', validBumpIds);

        if (bumpProducts) {
          for (const bump of bumpProducts) {
            const price = validBumpMap.get(bump.id)!;
            validatedBumps.push({ product: bump, bumpPrice: price });
          }
        }
      }
    }

    // Backward compat: expose first bump as bumpProduct for downstream code
    const bumpProduct = validatedBumps.length > 0 ? validatedBumps[0].product : null;

    // 5. Fetch and validate coupon using secure DB function
    // SECURITY: Must use verify_coupon RPC which checks all constraints:
    // - usage_limit_global, usage_limit_per_user
    // - expires_at, starts_at
    // - allowed_emails, allowed_product_ids
    // - Race condition prevention with reservations
    let appliedCoupon = null;
    if (couponCode) {
      if (await couponBudgetSpent(couponCode, { checkout: true })) return rateLimitedResponse(COUPON_RATE_WINDOW_SECONDS);
      const { data: couponRaw, error: couponError } = await dataClient.rpc('verify_coupon', {
        code_param: normalizeCouponCode(couponCode),
        product_id_param: productId,
        customer_email_param: finalEmail || null,
        currency_param: product.currency,
        reserve_param: false,
        p_session_id: ownSessionId ?? undefined,
      });
      const couponResult = couponRaw as {
        valid: boolean;
        id: string;
        code: string;
        discount_type: 'percentage' | 'fixed' | 'set_price';
        discount_value: number;
        exclude_order_bumps: boolean;
        allowed_product_ids?: string[];
        error?: string;
      } | null;

      if (couponError) {
        console.error('Coupon verification error:', couponError);
        return NextResponse.json(
          { error: 'Failed to verify coupon. Please try again.' },
          { status: 500 }
        );
      } else if (couponResult?.valid) {
        appliedCoupon = {
          id: couponResult.id,
          code: couponResult.code,
          discount_type: couponResult.discount_type,
          discount_value: couponResult.discount_value,
          exclude_order_bumps: couponResult.exclude_order_bumps,
          allowed_product_ids: couponResult.allowed_product_ids || [],
        };
      } else {
        // SECURITY: Don't silently ignore invalid coupon - user expects discount!
        // This prevents charging full price when user thought they had a discount
        if (!await recordRejectedCouponAttempt(couponCode, { checkout: true })) return rateLimitedResponse(COUPON_RATE_WINDOW_SECONDS);
        return NextResponse.json({ error: COUPON_REJECTED_MESSAGE }, { status: 400 });
      }
    }

    // A limited code or sale is only checked here; "Pay" holds it. Such a session is payable for an hour.
    let unitPrice: number = eventCheckout?.success ? eventCheckout.price : getEffectiveUnitPrice(product);
    const onLimitedSale = () => !product.event_mode && customAmount === undefined
      && product.sale_quantity_limit != null && unitPrice === product.sale_price;
    let limited = false;
    if (appliedCoupon || onLimitedSale()) {
      const check = () => holdCheckout(dataClient, { sessionId: ownSessionId, store: false, productId, couponId: appliedCoupon?.id ?? null, quantity,
        unitPrice, currency: product.currency, email: finalEmail, source: null, expiresAt: null });
      let hold = await check();
      if (!hold.ok && hold.left === 0 && saleSoldOut === true) {
        unitPrice = product.price;
        hold = await check();
      }
      if (!hold.ok) {
        return NextResponse.json(hold.reason === 'sale' ? saleUnitsRefusal(hold.left ?? 0) : { error: COUPON_REJECTED_MESSAGE }, { status: hold.reason === 'sale' ? 409 : 400 });
      }
      limited = hold.limited;
    }

    // 6. Calculate pricing using centralized function (multi-bump aware)
    const pricing = calculatePricing({
      baseProductId: product.id,
      // Charge the active sale price (Omnibus) when running; coupon stacks on top.
      productPrice: unitPrice * quantity,
      productCurrency: product.currency,
      quantity,
      customAmount,
      bumps: validatedBumps.map(vb => ({ id: vb.product.id, price: vb.bumpPrice, selected: true })),
      coupon: appliedCoupon ? {
        discount_type: appliedCoupon.discount_type,
        discount_value: appliedCoupon.discount_value,
        code: appliedCoupon.code,
        exclude_order_bumps: appliedCoupon.exclude_order_bumps,
        allowed_product_ids: appliedCoupon.allowed_product_ids,
      } : null,
    });

    const totalAmount = toStripeCents(pricing.totalGross, product.currency);
    // A legacy product priced under Stripe's minimum must not end in a generic 500.
    if (isBelowMinimumCharge(totalAmount, product.currency)) {
      console.error(`[create-payment-intent] Total below Stripe minimum charge: product=${product.id} amount=${totalAmount} ${product.currency}`);
      return NextResponse.json({ error: 'Product price is below the minimum charge', code: 'AMOUNT_BELOW_MINIMUM' }, { status: 422 });
    }

    // 7a. Handle 100% coupon — skip Stripe, grant access directly.
    // The grant RPC runs as the buyer (auth.uid()), re-validates the coupon and
    // records the redemption atomically with the access row, so a refused grant
    // leaves the coupon untouched.
    if (!product.event_mode && pricing.isFreeWithCoupon && user && appliedCoupon) {
      // A full-discount coupon grants the product with its add-ons and is redeemed with that grant;
      // a buyer who already owns the product gets nothing new from it, so the coupon is not applied.
      if (hasActiveAccess) {
        return NextResponse.json({ error: OWNED_PRODUCT_FREE_COUPON_ERROR, code: 'COUPON_OWNED_PRODUCT' }, { status: 400 });
      }
      const released = await releasePreviousSession();
      if (released) return released;
      const grant = await grantFreeProductAccess(supabase, dataClient, {
        product: { id: product.id, slug: product.slug },
        user: { id: user.id, email: user.email ?? '' },
        couponCode: appliedCoupon.code,
        locale: checkoutLocale,
      });

      if (grant.maintenance) return NextResponse.json(maintenanceErrorBody(), { status: 503 });
      if (!grant.accessGranted) {
        // Access that arrived during this request leaves the coupon unused, so it gives no add-ons either.
        const { data: held } = await dataClient.from('user_product_access').select('access_expires_at')
          .eq('user_id', user.id).eq('product_id', product.id).maybeSingle();
        if (held && (!held.access_expires_at || new Date(held.access_expires_at) > new Date())) {
          return NextResponse.json({ error: OWNED_PRODUCT_FREE_COUPON_ERROR, code: 'COUPON_OWNED_PRODUCT' }, { status: 400 });
        }
        return NextResponse.json(
          { error: grant.error || 'Failed to grant access' },
          { status: 400 }
        );
      }
      if (grant.alreadyHadAccess) {
        return NextResponse.json({ error: OWNED_PRODUCT_FREE_COUPON_ERROR, code: 'COUPON_OWNED_PRODUCT' }, { status: 400 });
      }
      await recordFreeAttribution(dataClient, product.id, user.id, attribution, attributionCtx);

      // Bumps are covered by the same coupon (the order total is zero).
      if (validatedBumps.length > 0) {
        const bumpGrantResults = await Promise.all(
          validatedBumps.map(vb =>
            dataClient.rpc('grant_product_and_bundle_components', {
              user_id_param: user.id,
              product_id_param: vb.product.id,
              override_duration_days_param: accessOverrides[vb.product.id] ?? undefined,
            })
          )
        );
        for (let i = 0; i < bumpGrantResults.length; i++) {
          if (bumpGrantResults[i].error) {
            console.error(`[create-payment-intent] Free coupon bump grant error for ${validatedBumps[i].product.slug}:`, bumpGrantResults[i].error);
          }
        }
      }

      return NextResponse.json({ freeAccess: true });
    }

    // 7a. Handle 100% coupon for guests — require login first
    if (!product.event_mode && pricing.isFreeWithCoupon && !user) {
      return NextResponse.json(
        { error: 'Please log in to use this coupon for free access' },
        { status: 401 }
      );
    }

    // 7b. Create Checkout Session for Elements
    const bumpIds = validatedBumps.map(vb => vb.product.id);
    const truncatedBumpIds = (() => {
      const ids = bumpIds.join(',');
      if (ids.length > 500) {
        const truncated = ids.slice(0, 500);
        return truncated.slice(0, truncated.lastIndexOf(','));
      }
      return ids;
    })();
    const checkoutMetadata: Record<string, string> = {
      locale: checkoutLocale,
      product_id: productId,
      product_name: product.name,
      user_id: user?.id || '',
      email: finalEmail || '',
      first_name: sanitizeMetadataField(firstName, 100),
      last_name: sanitizeMetadataField(lastName, 100),
      terms_accepted: termsAccepted ? 'true' : '',
      // Multi-bump: comma-separated IDs (truncated to stay within Stripe 500-char metadata limit)
      bump_product_ids: truncatedBumpIds,
      bump_product_id: bumpProduct?.id || '',  // Legacy: first bump for backward compat
      bump_product_name: bumpProduct?.name || '',
      has_bump: validatedBumps.length > 0 ? 'true' : '',
      bump_count: validatedBumps.length.toString(),
      coupon_code: appliedCoupon?.code || '',
      coupon_id: appliedCoupon?.id || '',
      has_coupon: appliedCoupon ? 'true' : 'false',
      coupon_discount: appliedCoupon ? `${appliedCoupon.discount_value}${appliedCoupon.discount_type === 'percentage' ? '%' : product.currency}` : '',
      discount_amount: pricing.discountAmount.toString(),
      needs_invoice: needsInvoice ? 'true' : 'false',
      nip: stripeMetadataValue(nip),
      company_name: stripeMetadataValue(companyName),
      address: stripeMetadataValue(address),
      city: stripeMetadataValue(city),
      postal_code: stripeMetadataValue(postalCode),
      country: stripeMetadataValue(country),
      success_url: successUrl || '',
      custom_amount: pricing.isPwyw ? pricing.basePrice.toString() : '',
      is_pwyw: pricing.isPwyw ? 'true' : 'false',
      repurchase: explicitRepurchase ? 'true' : 'false',
      [ATTRIBUTION_REF_KEY]: attributionRef,
      // The browser placing the order: its payment link signs in without a click.
      ...orderDeviceMetadata(request),
      // Installation marker, also on the PaymentIntent (@see lib/stripe/instance-marker.ts)
      [STRIPE_INSTANCE_METADATA_KEY]: await getStripeInstanceId(),
    };

    const returnUrl = buildCheckoutReturnUrl({ origin: getCanonicalOrigin(request), productId: product.id, productSlug: product.slug, locale: checkoutLocale, successUrl });
    // Build one Stripe line item per product (main + each bump) via the shared builder
    // — identical to the embedded flow (DRY) — so per-line tax can be captured. The
    // guard below asserts the split preserves the exact total that was charged before.
    const checkoutConfig = await getCheckoutConfig();
    const { specs } = buildCheckoutLineSpecs({
      main: {
        id: product.id,
        name: product.name,
        description: product.description,
        currency: product.currency,
        vatRate: product.vat_rate,
        priceIncludesVat: product.price_includes_vat,
        vatExempt: product.vat_exempt,
      },
      mainPrice: pricing.basePrice / quantity,
      quantity,
      bumps: validatedBumps.map((vb) => ({
        product: {
          id: vb.product.id,
          name: vb.product.name,
          description: vb.product.description,
          currency: vb.product.currency,
          vatRate: vb.product.vat_rate,
          priceIncludesVat: vb.product.price_includes_vat,
          vatExempt: vb.product.vat_exempt,
        },
        price: vb.bumpPrice,
      })),
      coupon: appliedCoupon
        ? {
            discount_type: appliedCoupon.discount_type,
            discount_value: appliedCoupon.discount_value,
            code: appliedCoupon.code,
            exclude_order_bumps: appliedCoupon.exclude_order_bumps,
            allowed_product_ids: appliedCoupon.allowed_product_ids,
          }
        : null,
      taxMode: checkoutConfig.tax_mode,
    });

    // SAFETY: per-line split must never change the charged total. Both totalAmount and
    // these specs derive from the same allocateCouponDiscount, so equality holds by
    // construction; refuse checkout if pricing diverges.
    const lineItemsTotalMinor = specs.reduce((sum, s) => sum + s.unitAmountMinor, 0);
    if (lineItemsTotalMinor !== totalAmount) {
      console.error(
        `[create-payment-intent] Tax-split total mismatch: lines=${lineItemsTotalMinor} expected=${totalAmount} product=${product.id}`
      );
      return NextResponse.json({ error: 'Failed to initialize checkout session' }, { status: 500 });
    }

    const lineItems = await buildStripeLineItems(specs, {
      resolveTaxRate: getOrCreateStripeTaxRate,
    });

    const checkoutSessionParams: CheckoutSessionCreateParams = {
      mode: 'payment',
      ui_mode: 'elements',
      line_items: lineItems as CheckoutSessionCreateParams['line_items'],
      return_url: returnUrl,
      locale: checkoutLocale,
      customer_email: finalEmail || undefined,
      client_reference_id: user?.id || finalEmail || undefined,
      metadata: checkoutMetadata,
      // Tax: mirror embedded so on-site captures VAT consistently. In local mode (default)
      // automatic_tax is disabled and per-line tax_rates carry the tax; in stripe_tax mode
      // Stripe computes it. (tax_id_collection/billing_address parity deferred — UX change.)
      automatic_tax: checkoutConfig.automatic_tax,
      payment_intent_data: {
        metadata: checkoutMetadata,
        receipt_email: finalEmail || undefined,
      },
    };

    // Fetch payment method configuration
    const { data: paymentConfig } = await dataClient
      .from('payment_method_config')
      .select('*')
      .eq('id', 1)
      .single() as { data: PaymentMethodConfig | null };

    // Apply payment method configuration based on mode
    // SECURITY: Payment method configuration is applied server-side only.
    // Client cannot override which payment methods are available.
    // FALLBACK STRATEGY: If config is missing/invalid, we fallback to Stripe's
    // Dynamic payment methods to ensure checkout always works. This is logged
    // for monitoring but doesn't expose any sensitive information.
    if (paymentConfig) {
      switch (paymentConfig.config_mode) {
        case 'automatic':
          // Checkout Sessions use Stripe automatic payment methods by default.
          break;

        case 'stripe_preset':
          // Use specific Stripe Payment Method Configuration
          if (paymentConfig.stripe_pmc_id) {
            checkoutSessionParams.payment_method_configuration = paymentConfig.stripe_pmc_id;
          } else {
            // Fallback to automatic if PMC ID is missing
            console.warn('[create-payment-intent] stripe_preset mode but no PMC ID, falling back to automatic');
          }
          break;

        case 'custom':
          // Use explicit payment method types with currency filtering
          const enabledMethods = getEnabledPaymentMethodsForCurrency(
            paymentConfig,
            product.currency
          );

          // Apple Pay & Google Pay are card wallets — they require 'card' in
          // allowed_payment_method_types to appear in ExpressCheckoutElement.
          if (paymentConfig.enable_express_checkout &&
              (paymentConfig.enable_apple_pay || paymentConfig.enable_google_pay) &&
              !enabledMethods.includes('card')) {
            enabledMethods.push('card');
          }

          const checkoutPaymentMethods = enabledMethods.filter(method => method !== 'link');
          if (checkoutPaymentMethods.length > 0) {
            checkoutSessionParams.allowed_payment_method_types =
              checkoutPaymentMethods as CheckoutPaymentMethodType[];
          } else {
            // Fallback if no methods match currency and no express checkout
            console.warn('[create-payment-intent] No payment methods match currency, falling back to automatic');
          }
          break;
      }
    } else {
      // Fallback if config is missing (shouldn't happen due to migration seed)
      // This ensures checkout always works even if config table is empty/corrupted
      console.warn('[create-payment-intent] Payment config not found, using automatic mode');
    }

    const stripe = await getStripeServer();
    if (!stripe) {
      return NextResponse.json(
        { error: 'Payment system not configured. Please configure Stripe in admin settings.' },
        { status: 503 }
      );
    }

    const orderLines = buildOrderSnapshotLines(specs, { orderBumpIds, accessOverrides }).map(line =>
      eventCheckout?.success && line.item_type === 'main_product'
        ? { ...line, session_id: eventCheckout.sessionId } : line);
    const pendingOrder = (session: Pick<Stripe.Checkout.Session, 'id' | 'livemode' | 'expires_at'>) => ({
      payment_provider: 'stripe',
      livemode: session.livemode,
      coupon_id: appliedCoupon?.id ?? null,
      session_id: session.id,
      user_id: user?.id || null,
      product_id: productId,
      customer_email: finalEmail || 'pending@sellf.app', // Fallback for guests without email
      amount: totalAmount,
      currency: product.currency,
      stripe_payment_intent_id: null,
      status: 'pending',
      expires_at: product.event_mode
        ? new Date(session.expires_at * 1000).toISOString()
        : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      metadata: {
        ...checkoutMetadata,
        ...(product.event_mode ? { event_ip: eventIp } : {}),
        // A checkout that holds at "Pay": paid without a hold after the limit, it waits for the seller.
        checkout_holds: true,
        // Full bump list (not subject to Stripe's 500-char metadata limit)
        bump_product_ids_full: bumpIds,
      },
      custom_field_values: validatedCustomFieldValues,
    });

    // Cart change (quantity, add-on, coupon, amount) on the buyer's open session: update that
    // session instead of opening a new one. The new cart is stored as the next version and the
    // session locked before Stripe is called; it becomes the saved order only once Stripe
    // confirms it. Any failure or unclear outcome keeps every version payable (the webhook
    // settles the one Stripe charged), closes the old session below and opens a new one, as
    // before. A second update of the same session meanwhile gets 409 and the browser retries.
    // Event orders hold seats for the ordered quantity and always get a new session.
    const reusable = !previousReleased && !product.event_mode
      ? await findReusableCheckoutSession(stripe, {
          clientSecret, bindingToken: previousBindingToken, productId, userId: user?.id ?? null,
          email: finalEmail, locale: checkoutLocale, successUrl: successUrl || '',
        })
      : null;
    // A session that stays payable for longer than a limited hold may last is replaced.
    if (reusable && !(limited && reusable.expires_at - Date.now() / 1000 > LIMITED_SESSION_SECONDS)) {
      // The first visit keeps its purchase source (@see lib/attribution/store.ts).
      checkoutMetadata[ATTRIBUTION_REF_KEY] = reusable.metadata?.[ATTRIBUTION_REF_KEY] || attributionRef;
      const start = await beginPendingOrderUpdate(dataClient, pendingOrder(reusable), orderLines);
      if (start.status === 'busy') {
        return NextResponse.json({ error: 'Checkout is being updated, please retry', code: CHECKOUT_UPDATE_IN_PROGRESS }, { status: 409 });
      }
      const confirmed = start.status === 'started' && await updateCheckoutSessionCart(stripe, reusable.id, {
        lineItems: lineItems as Stripe.Checkout.SessionUpdateParams.LineItem[],
        metadata: checkoutMetadata,
        expectedSubtotal: lineItemsTotalMinor,
        version: start.version,
      });
      const saved = start.status === 'started' && await finishPendingOrderUpdate(dataClient, reusable.id, start.version, confirmed);
      if (confirmed && saved) {
        return NextResponse.json({
          clientSecret,
          checkoutSessionId: reusable.id,
          expiresInSeconds: Math.max(0, reusable.expires_at - Math.floor(Date.now() / 1000)),
          paymentIntentId: null,
          bindingToken: previousBindingToken,
        });
      }
      checkoutMetadata[ATTRIBUTION_REF_KEY] = attributionRef;
    }
    const released = await releasePreviousSession();
    if (released) return released;
    // The session the page named as closed may still be open (its request on the way out was lost).
    // Its hold would refuse this buyer at "Pay"; a paid session or one waiting for the bank stays.
    if (!clientSecret && ownSessionId) {
      const closed = await expireBoundCheckoutSession(stripe, dataClient, ownSession);
      if (!closed.success) console.error('[create-payment-intent] Left session stays open:', closed.error);
    }

    // stripe_tax + on-site (Elements): the session is otherwise a guest-by-email checkout with
    // no Customer. Attach a Customer NOW so that update-payment-metadata can later set the
    // buyer's country + EU VAT-ID on it (the buyer hasn't typed them yet at this point — they
    // arrive on submit). A Checkout Session's customer can't be set after creation, so it must
    // be attached here. Gated on stripe_tax → the local guest path is byte-identical.
    if (checkoutConfig.tax_mode === 'stripe_tax' && finalEmail) {
      const taxCustomerId = await getOrCreateStripeCustomer({ email: finalEmail, userId: user?.id }, stripe);
      checkoutSessionParams.customer = taxCustomerId;
      delete checkoutSessionParams.customer_email; // Stripe rejects customer + customer_email together
    }

    if (product.event_mode || limited) {
      checkoutSessionParams.expires_at = Math.floor(Date.now() / 1000) + (product.event_mode ? 1800 : LIMITED_SESSION_SECONDS);
    }
    const checkoutSession = await stripe.checkout.sessions.create(checkoutSessionParams);
    // Stored before the pending order row: the snapshot trigger reads it when the order is paid.
    await storeCheckoutAttribution(dataClient, [attributionRef, checkoutSession.id], attribution, attributionCtx);

    if (!checkoutSession.client_secret) {
      console.error('[create-payment-intent] Checkout Session missing client_secret', checkoutSession.id);
      return NextResponse.json(
        { error: 'Failed to initialize checkout session' },
        { status: 500 }
      );
    }

    // The pending row is where the buyer details are stored before payment and where abandoned
    // carts are recovered from; without it the session must not be used.
    const checkoutBindingToken = signCheckoutBinding({
      stripeObjectId: checkoutSession.id,
      userId: user?.id ?? null,
      productId,
    });
    let placementFailure: { error?: string; status?: number } | null = null;
    try {
      const placed = await placeOrder(dataClient, pendingOrder(checkoutSession), orderLines);
      if (!placed.success) { placementFailure = placed; throw new Error(placed.error); }
    } catch (insertError) {
      console.error('[create-payment-intent] Failed to save pending transaction:', insertError);
      await expireBoundCheckoutSession(stripe, dataClient, {
        clientSecret: checkoutSession.client_secret,
        bindingToken: checkoutBindingToken,
      });
      return NextResponse.json({ error: placementFailure?.status ? placementFailure.error : 'Failed to initialize checkout session' }, { status: placementFailure?.status ?? 500 });
    }

    return NextResponse.json({
      clientSecret: checkoutSession.client_secret,
      checkoutSessionId: checkoutSession.id,
      expiresInSeconds: Math.max(0, checkoutSession.expires_at - Math.floor(Date.now() / 1000)),
      paymentIntentId: null,
      bindingToken: checkoutBindingToken,
    });
  } catch (error) {
    if (error instanceof ApiPayloadTooLargeError) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }
    // stripe_tax is enabled but the seller's Stripe account has no Tax origin/head-office address.
    // Surface a clear, diagnosable error instead of a generic 500. Actionable detail goes to the
    // log (for the seller); the buyer-facing message stays generic.
    if (isStripeTaxNotConfiguredError(error)) {
      console.error(
        '[create-payment-intent] STRIPE_TAX_NOT_CONFIGURED — stripe_tax is on but the Stripe account has no Tax address. ' +
        'Configure it at Stripe Dashboard → Tax settings, or switch tax mode to "local". Stripe said:',
        error instanceof Error ? error.message : error
      );
      return NextResponse.json(
        { error: 'Checkout is temporarily unavailable due to a tax configuration issue. Please try again later.', code: 'STRIPE_TAX_NOT_CONFIGURED' },
        { status: 503 }
      );
    }
    // Defense in depth for minimums the local table does not know (measured for PLN).
    if (isStripeAmountTooSmall(error)) {
      console.error('[create-payment-intent] Stripe amount_too_small:', error instanceof Error ? error.message : error);
      return NextResponse.json({ error: 'Product price is below the minimum charge', code: 'AMOUNT_BELOW_MINIMUM' }, { status: 422 });
    }
    console.error('Error creating payment intent:', error);
    return NextResponse.json(
      { error: 'Failed to create payment intent' },
      { status: 500 }
    );
  }
}
