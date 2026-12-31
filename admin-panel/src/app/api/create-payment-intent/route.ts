import { NextRequest, NextResponse } from 'next/server';
import { validateOrderFieldValues } from '@/lib/license-keys/order-field-values';
import Stripe from 'stripe';
import { resolveEventCheckout } from '@/lib/events/checkout';
import { checkoutCurrency, checkoutFX, currencyUnavailable, productCurrencyRequired } from '@/lib/fx/checkout';
import { getClientIp, rateLimitSource } from '@/lib/security/client-ip';
import { holdCheckout, saleUnitsRefusal, LIMITED_SESSION_SECONDS } from '@/lib/checkout/holds';
import { COUPON_REJECTED_MESSAGE, couponBudgetSpent, recordRejectedCouponAttempt } from '@/lib/coupons/rejection-limit';
import { COUPON_RATE_WINDOW_SECONDS, rateLimitedResponse } from '@/lib/api/rate-limited-response';
import { storedCheckoutProfileSchema } from '@/lib/checkout-modules/profile';
import { valueSchema as quantitySchema } from '@/lib/checkout-modules/quantity';
import { buildCheckoutReturnUrl } from '@/lib/checkout/return-url';
import { checkoutUser } from '@/lib/checkout/checkout-user';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkRateLimit, getRateLimitIdentifier } from '@/lib/rate-limiting';
import { getEffectiveUnitPrice, isSalePriceActive } from '@/lib/services/omnibus';
import { minimumChargeAmount, toMinorUnits } from '@/lib/currency/minor-units';
import { eligibleTrialDays } from '@/lib/subscriptions/trial';
import { belowSellerMinimum, validateCustomAmount } from '@/lib/payment/custom-amount';
import { getStripeServer } from '@/lib/stripe/server';
import { checkRenewal, renewalRef, renewalRequest, savedRenewal } from '@/lib/orders/renewal-checkout';
import type { RenewalOffer } from '@/lib/orders/renewal-checkout';
import { bumpOfferCookie } from '@/lib/orders/bump-offer';
import { holdingSessionId, ownCheckoutSessionId, pendingAccountSessions, releaseCheckoutSession } from '@/lib/stripe/checkout-expiration';
import { findReusableCheckoutSession, updateCheckoutSessionCart } from '@/lib/stripe/checkout-session-update';
import { CHECKOUT_UPDATE_IN_PROGRESS } from '@/lib/checkout/request-error';
import { isStripeTaxNotConfiguredError } from '@/lib/stripe/tax-errors';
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
import { paymentModeProblem, salesMode } from '@/lib/orders/payment-mode';
import { validateCheckoutModules } from '@/lib/checkout-modules/validate';
import { getCheckoutConfig } from '@/lib/stripe/checkout-config';
import { getOrCreateStripeCustomer } from '@/lib/stripe/customer';
import { resolveLocalSubscriptionTaxRateId } from '@/lib/stripe/tax-rate-manager';
import { getOrCreateStripePriceForProduct } from '@/lib/stripe/product-price';
import { buildSubscriptionSessionConfig } from '@/lib/stripe/subscription-checkout';
import { ensureStripeProduct } from '@/lib/stripe/ensure-product';
import { getStripeInstanceId } from '@/lib/stripe/instance-marker';
import { getCanonicalOrigin } from '@/lib/utils/canonical-url';
import { signCheckoutBinding } from '@/lib/security/checkout-binding';
import { canRenewExpiredLicenseWithActiveAccess } from '@/lib/license-keys/renewal';
import { findIssuedLicense } from '@/lib/license-keys/lookup';
import { grantFreeProductAccess } from '@/lib/services/free-product-access';
import { maintenanceErrorBody } from '@/lib/maintenance/guard';
import { beginPendingOrderUpdate, finishPendingOrderUpdate } from '@/lib/orders/place-order';
import {
  buildCheckoutSessionParams, checkoutAmounts, loadCheckoutBumps, openCheckoutOrder, pendingCheckoutOrder, priceCheckoutOrder, validateCheckoutAmount, verifyCheckoutCoupon,
  type CheckoutOrderCoupon, type CheckoutOrderInput,
} from '@/lib/orders/checkout-order';
import { readJsonBody, ApiPayloadTooLargeError } from '@/lib/api/body-limit';
import { ATTRIBUTION_REF_KEY, attributionRequestContext, recordFreeAttribution, storeCheckoutAttribution } from '@/lib/attribution/store';
import { orderDeviceMetadata } from '@/lib/auth/magic-link/device-binding';
import { isBelowMinimumCharge } from '@/lib/currency/minor-units';
import { isStripeAmountTooSmall } from '@/lib/payment/minimum-charge';
import { sanitizeMetadataField } from '@/lib/stripe/security';
import { isOwnPageWrite } from '@/lib/security/session-write-guard';

const OWNED_PRODUCT_FREE_COUPON_ERROR = 'This coupon cannot be used for a product you already have access to';

type CheckoutSessionCreateParams = NonNullable<Parameters<Stripe['checkout']['sessions']['create']>[0]>;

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
    const user = await checkoutUser(supabase);
    if (user === undefined) return NextResponse.json({ error: 'Account unavailable' }, { status: 503 });

    const body = await readJsonBody<any>(request);
    const action = body?.expireOnly === true ? 'check_checkout_payment' : 'create_payment_intent';
    const rateLimitOk = await checkRateLimit(action, 60, 5, user?.id);
    if (!rateLimitOk) {
      return NextResponse.json(
        { error: 'Too many payment attempts. Please try again later.' },
        { status: 429 }
      );
    }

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
      moduleValues, // Managed only: profile answers Sellf collects before the Stripe frame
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

    let renewal: RenewalOffer | undefined;
    if (body.renewal !== undefined && expireOnly !== true) {
      const parsed = renewalRequest.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: 'Invalid renewal order' }, { status: 400 });
      if (!user) return NextResponse.json({ error: 'Sign in to renew' }, { status: 401 });
      const decision = await checkRenewal(productId, parsed.data.renewal);
      if (!decision.ok) return NextResponse.json(decision, { status: decision.status });
      renewal = decision.offer;
    }

    // A returning tab names a session it asked to close. Exclude its holds as usual,
    // but verify the outcome before replacing it or granting free access.
    const namedRenewal = expireOnly === true && typeof previousBindingToken === 'string' && previousBindingToken.startsWith('r.')
      ? previousBindingToken.split('.')[1] : undefined;
    const ownSessionId = ownCheckoutSessionId(clientSecret ?? ownSession?.clientSecret,
      previousBindingToken ?? ownSession?.bindingToken, { userId: user?.id ?? null, productId,
        renewal: namedRenewal ?? (renewal && renewalRef(renewal)) });
    let previous = !clientSecret && ownSessionId ? ownSession : { clientSecret, bindingToken: previousBindingToken };
    let accountSessionId: string | undefined;
    if (expireOnly === true && body.renewal === true && clientSecret == null) {
      if (!user?.email_confirmed_at) return NextResponse.json({ error: 'Sign in to renew' }, { status: 401 });
      // Another device has no saved pair. Use the grant on the pending order even if the offer has since changed.
      const { data: pending, error } = await dataClient.from('payment_transactions')
        .select('session_id, renewal:metadata->sellf_renewal')
        .eq('user_id', user.id).eq('product_id', productId).eq('status', 'pending')
        .not('metadata->sellf_renewal', 'is', null)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
      if (error) return NextResponse.json({ error: 'Order unavailable' }, { status: 503 });
      if (!pending) return NextResponse.json({ success: true });
      const grant = savedRenewal.safeParse(pending.renewal);
      if (!pending.session_id || !grant.success) return NextResponse.json({ error: 'Order unavailable' }, { status: 503 });
      accountSessionId = pending.session_id;
      previous = { clientSecret: pending.session_id, bindingToken: signCheckoutBinding({
        stripeObjectId: pending.session_id, userId: user.id, productId, renewal: renewalRef(grant.data),
      }) };
    }
    const releasePreviousSession = async (): Promise<NextResponse | null> => {
      if (expireOnly !== true && (!previous.clientSecret ||
        Boolean(renewal) !== (typeof previous.bindingToken === 'string' && previous.bindingToken.startsWith('r.')))) return null;
      const cancelAction = body.cancelAction === true && !!(accountSessionId ?? ownSessionId);
      // A missing renewal is released only by the account lookup above.
      const problem = await releaseCheckoutSession(dataClient, previous, cancelAction, accountSessionId ?? (namedRenewal ? null : ownSessionId));
      return problem ? NextResponse.json({ error: problem.error, code: problem.code }, { status: problem.status }) : null;
    };
    if (expireOnly === true) return (await releasePreviousSession()) ?? NextResponse.json({ success: true });
    /** Closes these account sessions; answers when one of them can still charge. */
    const closeAccountSessions = async (sessions: NonNullable<Awaited<ReturnType<typeof pendingAccountSessions>>>) => {
      for (const { id, pair } of sessions) {
        const waiting = await releaseCheckoutSession(dataClient, pair, false, id);
        if (waiting) return NextResponse.json({ error: waiting.error, code: waiting.code,
          cardSession: waiting.status === 409 ? pair : undefined }, { status: waiting.status });
      }
      return null;
    };
    // One payment per order: the account may have started another one on a different device.
    const releaseEarlierSessions = async (): Promise<NextResponse | null> => {
      const released = await releasePreviousSession();
      if (released || !user || renewal) return released;
      const pending = await pendingAccountSessions(dataClient, user.id, productId);
      if (!pending) return NextResponse.json({ error: 'Order unavailable' }, { status: 503 });
      return closeAccountSessions(pending);
    };
    // Requests of one account can run side by side, so it looks again once this order is saved: the newest
    // order stays. Every request reads after its own save, so at most one session stays payable.
    const keepNewestSession = async (sessionId: string): Promise<NextResponse | null> => {
      if (!user || renewal) return null;
      const pending = await pendingAccountSessions(dataClient, user.id, productId);
      if (!pending) return NextResponse.json({ error: 'Order unavailable' }, { status: 503 });
      if (pending[0]?.id !== sessionId) {
        return NextResponse.json({ error: 'Checkout session has expired', code: 'checkout_session_expired' }, { status: 409 });
      }
      return closeAccountSessions(pending.slice(1));
    };

    // What the account's payment on another device holds (seat, coupon use, sale unit) is free for this buyer.
    const accountSessions = user && !renewal ? await pendingAccountSessions(dataClient, user.id, productId) : [];
    if (!accountSessions) return NextResponse.json({ error: 'Order unavailable' }, { status: 503 });
    const holderId = holdingSessionId(ownSessionId, accountSessions);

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

    const bumps = product.product_type === 'subscription' ? [] : await loadCheckoutBumps(dataClient, product, requestedBumpIds,
      bumpId => request.cookies.get(bumpOfferCookie(bumpId))?.value);
    // Told to the page, so it shows the regular price before the buyer pays.
    const endedBumpOffers = bumps.filter(bump => bump.offerEnded).map(bump => bump.product.id);
    const choice = checkoutCurrency.safeParse(body.currency);
    if (!choice.success) return NextResponse.json(currencyUnavailable, { status: 400 });
    const currency = choice.data ?? product.currency;
    const convert = currency !== product.currency;
    if (convert && renewal) return NextResponse.json(productCurrencyRequired, { status: 400 });
    if (convert && [product, ...bumps.map(b => b.product)].some(p =>
      p.event_mode || p.product_type === 'subscription' || salesMode(p) === 'managed')) {
      return NextResponse.json(productCurrencyRequired, { status: 400 });
    }
    // Managed Payments has no "Pay" step on our side: everything Sellf collects is checked and saved while the session opens.
    const managed = salesMode(product) === 'managed';
    const managedConfig = managed ? await getCheckoutConfig() : null;
    const problem = await paymentModeProblem(dataClient, product, {
      entry: 'page', locale: checkoutLocale, bumps, customAmount, termsAccepted, signedIn: !!user,
      collectTerms: managedConfig?.collect_terms_of_service, taxMode: managedConfig?.tax_mode,
    });
    if (problem) return NextResponse.json({ code: problem.code, error: problem.error }, { status: problem.status });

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
    const eventCheckout = product.event_mode ? await resolveEventCheckout(dataClient, {
      productId, sessionId: eventSessionId, email: finalEmail, ip: eventIp, quantity,
      replacing: holderId,
    }) : null;
    if (eventCheckout && !eventCheckout.success) {
      return NextResponse.json({ error: eventCheckout.error }, { status: eventCheckout.status });
    }

    // The renewal offer has already checked its own sale window.
    try {
      if (!renewal) ProductValidationService.validateTemporalAvailability(product as unknown as ValidatedProduct);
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
      { requireAll: managed },
    );
    if (!customFieldValuesResult.ok) {
      return NextResponse.json(
        { error: 'Invalid custom field values', details: customFieldValuesResult.errors },
        { status: 400 },
      );
    }
    const validatedCustomFieldValues = customFieldValuesResult.values;

    // Invoice modules stay with Stripe; the rest of the profile is saved with the managed order.
    let managedDetails: Record<string, unknown> | null = null;
    const ownModules = managed && profile?.success
      ? profile.data.modules.filter(module => module.id !== 'buyer' && module.id !== 'recipient') : [];
    if (ownModules.length) {
      const answers = Object.fromEntries(ownModules.map(module => [module.id, module.id === 'quantity' ? quantity : moduleValues?.[module.id]]));
      const result = validateCheckoutModules({ v: 1, modules: ownModules }, answers, { locale: checkoutLocale, currency: product.currency, termsAccepted });
      if (!result.success) return NextResponse.json({ errors: result.errors }, { status: result.status });
      managedDetails = result.details;
    }

    let canRenewLicense = false;
    let canRepurchaseTipJar = false;
    let hasActiveAccess = false;

    // 2. Check if user already has non-expired access.
    // Expired access is allowed to re-purchase — check access_expires_at.
    if (user && !renewal) {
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
        const isExpired = expiresAt !== null && expiresAt <= new Date();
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
            const released = await releasePreviousSession();
            if (released) return released;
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

      // A "pay what you want" subscription opens the same Checkout Session, priced inline with the
      // chosen amount. Coupons, bumps and a custom amount stay refused on a fixed price.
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

      const trialDays = await eligibleTrialDays(subscriptionProduct, { userId: user?.id, email: finalEmail, stripeCustomerId: customerId });
      subscriptionProduct.trial_days = trialDays;
      const customPrice = isPwywSubscription ? {
        amount: customAmount as number,
        stripeProductId: await ensureStripeProduct({
          stripe,
          dataClient,
          product: { id: product.id, name: product.name, stripe_product_id: product.stripe_product_id },
        }),
      } : undefined;
      const stripePriceId = customPrice ? undefined : await getOrCreateStripePriceForProduct(stripe, subscriptionProduct);
      const returnUrl = buildCheckoutReturnUrl({ origin: getCanonicalOrigin(request), productId: subscriptionProduct.id, productSlug: subscriptionProduct.slug, locale: checkoutLocale, successUrl });
      const subscriptionSessionParams = buildSubscriptionSessionConfig({
        product: subscriptionProduct,
        customerId,
        stripePriceId,
        customPrice,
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

    let reusable = clientSecret && !renewal && !product.event_mode
      ? await findReusableCheckoutSession(await getStripeServer(), {
          currency, salesMode: salesMode(product), clientSecret, bindingToken: previousBindingToken, productId, userId: user?.id ?? null,
          email: finalEmail, locale: checkoutLocale, successUrl: successUrl || '',
        })
      : null;
    const fx = convert ? await checkoutFX(dataClient, product.currency, currency, reusable?.id) : null;
    if (convert && !fx) return NextResponse.json(currencyUnavailable, { status: 400 });
    // An order without a saved rate (e.g. the product currency changed) is replaced at the current price.
    if (fx && !fx.saved) reusable = null;

    // Check before reserving a coupon. The pricing service also checks any replacement quote.
    if (customAmount !== undefined && (!fx || couponCode)) {
      const v = validateCheckoutAmount(customAmount, product, fx);
      if (!v.ok) return NextResponse.json({ error: v.error, code: fx ? 'INVALID_CUSTOM_AMOUNT' : undefined }, { status: 400 });
    }

    // Without a chosen amount the listed price is charged, and it must reach the seller's minimum too.
    // A chosen amount in another currency is checked against the converted minimum when priced.
    const lowPrice = product.event_mode || (fx && customAmount !== undefined) ? null
      : belowSellerMinimum(customAmount ?? getEffectiveUnitPrice(product), product);
    if (lowPrice) return NextResponse.json({ error: lowPrice }, { status: 400 });

    // 5. Coupon through verify_coupon (all limits, products, emails and the reservation); an invalid
    // coupon is refused, never silently dropped: the buyer expects the discount.
    let appliedCoupon: CheckoutOrderCoupon | null = null;
    if (couponCode) {
      if (await couponBudgetSpent(couponCode, { checkout: true })) return rateLimitedResponse(COUPON_RATE_WINDOW_SECONDS);
      const verified = await verifyCheckoutCoupon(dataClient, { code: couponCode, productId, email: finalEmail, currency: product.currency, sessionId: holderId });
      if (!verified.ok) {
        if (verified.rejected && !await recordRejectedCouponAttempt(couponCode, { checkout: true })) return rateLimitedResponse(COUPON_RATE_WINDOW_SECONDS);
        return NextResponse.json({ error: verified.error }, { status: verified.status });
      }
      appliedCoupon = verified.coupon;
    }

    // A limited code or sale is only checked here; "Pay" holds it. Such a session is payable for an hour.
    // Holds are counted in the product currency.
    let unitPrice: number = eventCheckout?.success ? eventCheckout.price : renewal?.unit_price ?? getEffectiveUnitPrice(product);
    const onLimitedSale = () => !product.event_mode && customAmount === undefined
      && product.sale_quantity_limit != null && unitPrice === product.sale_price
      // A renewal uses the pool only when it inherits the price of a running promotion.
      && (!renewal || (product.renewal_price == null && isSalePriceActive(product.sale_price, product.sale_price_until,
        product.sale_quantity_limit, product.sale_quantity_sold)));
    if (renewal && onLimitedSale() && !ownSessionId) {
      // A managed renewal may already hold the last unit for this same buyer.
      const { data: pending, error } = await dataClient.from('payment_transactions').select('id')
        .eq('user_id', user!.id).eq('product_id', productId).eq('status', 'pending')
        .contains('metadata', { sellf_renewal: { access_id: renewal.access_id, access_version: renewal.access_version } }).maybeSingle();
      if (error) return NextResponse.json({ error: 'Order unavailable' }, { status: 503 });
      if (pending) return NextResponse.json({ code: 'renewal_pending', error: 'Renewal pending' }, { status: 409 });
    }
    let limited = false;
    if (appliedCoupon || onLimitedSale()) {
      const check = () => holdCheckout(dataClient, { sessionId: holderId, store: false, productId, couponId: appliedCoupon?.id ?? null, quantity,
        unitPrice, currency: product.currency, email: finalEmail, source: null, expiresAt: null });
      let hold = await check();
      if (!hold.ok && hold.left === 0 && !renewal && saleSoldOut === true) {
        unitPrice = product.price;
        hold = await check();
      }
      if (!hold.ok) {
        return NextResponse.json(hold.reason === 'sale' ? saleUnitsRefusal(hold.left ?? 0) : { error: COUPON_REJECTED_MESSAGE }, { status: hold.reason === 'sale' ? 409 : 400 });
      }
      limited = hold.limited;
    }

    // 6. One pricing and order placement shared with the embedded checkout (@see lib/orders/checkout-order.ts).
    const { data: paymentConfig } = await dataClient
      .from('payment_method_config')
      .select('*')
      .eq('id', 1)
      .single() as { data: PaymentMethodConfig | null };
    const orderInput: CheckoutOrderInput = {
      uiMode: 'elements',
      fx: fx ?? undefined,
      product,
      // Charge the active sale price (Omnibus) when running; coupon stacks on top.
      unitPrice,
      renewal,
      limited,
      holdsAtPay: !managed,
      quantity,
      customAmount,
      bumps,
      coupon: appliedCoupon,
      email: finalEmail,
      userId: user?.id ?? null,
      locale: checkoutLocale,
      returnUrl: buildCheckoutReturnUrl({ origin: getCanonicalOrigin(request), productId: product.id, productSlug: product.slug, locale: checkoutLocale, successUrl }),
      attributionRef,
      metadata: {
        first_name: sanitizeMetadataField(firstName, 100),
        last_name: sanitizeMetadataField(lastName, 100),
        terms_accepted: termsAccepted ? 'true' : '',
        needs_invoice: needsInvoice ? 'true' : 'false',
        nip: stripeMetadataValue(nip),
        company_name: stripeMetadataValue(companyName),
        address: stripeMetadataValue(address),
        city: stripeMetadataValue(city),
        postal_code: stripeMetadataValue(postalCode),
        country: stripeMetadataValue(country),
        success_url: successUrl || '',
        repurchase: explicitRepurchase ? 'true' : 'false',
        // The browser placing the order: its payment link signs in without a click.
        ...orderDeviceMetadata(request),
      },
      customFieldValues: validatedCustomFieldValues,
      event: eventCheckout?.success ? { sessionId: eventCheckout.sessionId, ip: eventIp } : undefined,
      checkoutConfig: managedConfig ?? await getCheckoutConfig(),
      paymentConfig,
    };
    let pricing = priceCheckoutOrder(orderInput);
    if (!pricing.ok) return NextResponse.json({ error: pricing.error, code: pricing.code }, { status: pricing.status });

    // A free event order never opens a payment: the page registers the buyer instead (lib/services/free-event-order.ts).
    if (product.event_mode && pricing.totalMinor === 0) return NextResponse.json({ error: 'event_price_changed' }, { status: 409 });

    // A legacy product priced under Stripe's minimum must not end in a generic 500.
    if (isBelowMinimumCharge(pricing.totalMinor, pricing.currency)) {
      console.error(`[create-payment-intent] Total below Stripe minimum charge: product=${product.id} amount=${pricing.totalMinor} ${pricing.currency}`);
      return NextResponse.json({ error: 'Product price is below the minimum charge', code: 'AMOUNT_BELOW_MINIMUM' }, { status: 422 });
    }

    // 7a. Handle 100% coupon — skip Stripe, grant access directly.
    // The grant RPC runs as the buyer (auth.uid()), re-validates the coupon and
    // records the redemption atomically with the access row, so a refused grant
    // leaves the coupon untouched.
    if (!product.event_mode && pricing.isFree && user && appliedCoupon) {
      // A full-discount coupon grants the product with its add-ons and is redeemed with that grant;
      // a buyer who already owns the product gets nothing new from it, so the coupon is not applied.
      if (hasActiveAccess) {
        return NextResponse.json({ error: OWNED_PRODUCT_FREE_COUPON_ERROR, code: 'COUPON_OWNED_PRODUCT' }, { status: 400 });
      }
      const released = await releaseEarlierSessions();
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
      const bumpGrantResults = await Promise.all(bumps.map(bump =>
        dataClient.rpc('grant_product_and_bundle_components', {
          user_id_param: user.id, product_id_param: bump.product.id, override_duration_days_param: bump.accessDuration ?? undefined,
        })));
      bumpGrantResults.forEach((result, i) => {
        const refused = result.error ?? ((result.data as { success?: boolean; error?: string } | null)?.success === false
          ? (result.data as { error?: string }).error : null);
        if (refused) console.error(`[create-payment-intent] Free coupon bump grant error for ${bumps[i].product.slug}:`, refused);
      });

      return NextResponse.json({ freeAccess: true });
    }

    // 7a. Handle 100% coupon for guests — require login first
    if (!product.event_mode && pricing.isFree && !user) {
      return NextResponse.json(
        { error: 'Please log in to use this coupon for free access' },
        { status: 401 }
      );
    }

    // 7b. Checkout Session for Elements with its pending order
    const stripe = await getStripeServer();
    if (!stripe) {
      return NextResponse.json(
        { error: 'Payment system not configured. Please configure Stripe in admin settings.' },
        { status: 503 }
      );
    }
    let session = await buildCheckoutSessionParams(orderInput, pricing);
    const checkoutMetadata = session.metadata;
    // Cart change (quantity, add-on, coupon, amount) on the buyer's open session: update that
    // session instead of opening a new one. The new cart is stored as the next version and the
    // session locked before Stripe is called; it becomes the saved order only once Stripe
    // confirms it. Any failure or unclear outcome keeps every version payable (the webhook
    // settles the one Stripe charged), closes the old session below and opens a new one, as
    // before. A second update of the same session meanwhile gets 409 and the browser retries.
    // Event orders hold seats for the ordered quantity and always get a new session.
    // A session that stays payable for longer than a limited hold may last is replaced.
    if (reusable && !(limited && reusable.expires_at - Date.now() / 1000 > LIMITED_SESSION_SECONDS)) {
      // The first visit keeps its purchase source (@see lib/attribution/store.ts).
      checkoutMetadata[ATTRIBUTION_REF_KEY] = reusable.metadata?.[ATTRIBUTION_REF_KEY] || attributionRef;
      const start = await beginPendingOrderUpdate(dataClient, pendingCheckoutOrder(orderInput, pricing, checkoutMetadata, reusable), pricing.orderLines);
      if (start.status === 'busy') {
        return NextResponse.json({ error: 'Checkout is being updated, please retry', code: CHECKOUT_UPDATE_IN_PROGRESS }, { status: 409 });
      }
      const confirmed = start.status === 'started' && await updateCheckoutSessionCart(stripe, reusable.id, {
        lineItems: session.lineItems as Stripe.Checkout.SessionUpdateParams.LineItem[],
        metadata: checkoutMetadata,
        expectedSubtotal: pricing.totalMinor,
        version: start.version,
      });
      const saved = start.status === 'started' && await finishPendingOrderUpdate(dataClient, reusable.id, start.version, confirmed);
      if (confirmed && saved) {
        // The consent was given for the earlier cart; "Pay" records it again.
        await dataClient.from('payment_transactions').update({ delivery_consent: null }).eq('session_id', reusable.id).eq('status', 'pending');
        return NextResponse.json({
          uiMode: reusable.ui_mode,
          clientSecret,
          checkoutSessionId: reusable.id,
          expiresInSeconds: Math.max(0, reusable.expires_at - Math.floor(Date.now() / 1000)),
          paymentIntentId: null,
          bindingToken: previousBindingToken,
          endedBumpOffers,
          ...checkoutAmounts(pricing, unitPrice),
        });
      }
      checkoutMetadata[ATTRIBUTION_REF_KEY] = attributionRef;
      if (fx) {
        // A replacement session is a new order. Never submit the old margin to place_order.
        const fresh = await checkoutFX(dataClient, product.currency, currency);
        if (!fresh) return NextResponse.json(currencyUnavailable, { status: 400 });
        orderInput.fx = fresh;
        pricing = priceCheckoutOrder(orderInput);
        if (!pricing.ok) return NextResponse.json({ error: pricing.error, code: pricing.code }, { status: pricing.status });
        if (pricing.isFree || isBelowMinimumCharge(pricing.totalMinor, currency)) {
          return NextResponse.json(currencyUnavailable, { status: 400 });
        }
        session = await buildCheckoutSessionParams(orderInput, pricing);
      }
    }
    const released = await releaseEarlierSessions();
    if (released) return released;

    const opened = await openCheckoutOrder(stripe, dataClient, orderInput, pricing, session,
      // Stored before the pending order row: the snapshot trigger reads it when the order is paid.
      sessionId => storeCheckoutAttribution(dataClient, [attributionRef, sessionId], attribution, attributionCtx),
      managed ? async (sessionId, expiresAt) => {
        if (limited) {
          const held = await holdCheckout(dataClient, { sessionId, productId, couponId: appliedCoupon?.id ?? null, quantity,
            unitPrice, currency: product.currency, email: finalEmail, source: await getRateLimitIdentifier(), expiresAt });
          if (!held.ok) {
            return held.reason === 'sale'
              ? { ok: false, status: 409, ...saleUnitsRefusal(held.left ?? 0) }
              : { ok: false, status: 400, error: COUPON_REJECTED_MESSAGE };
          }
        }
        if (managedDetails) {
          const { data: saved, error } = await dataClient.rpc('set_payment_order_details', {
            p_details: managedDetails as never, p_product_id: productId, p_quantity: quantity, p_session_id: sessionId,
          });
          if (error || saved !== 1) return { ok: false, status: 500, error: 'Failed to save order details' };
        }
        if (!renewal) return null;
        const checked = await checkRenewal(productId, {
          shown_unit_price: renewal.unit_price, currency: renewal.currency, shown_days: renewal.duration_days, access_version: renewal.access_version,
        }, renewalRef(renewal));
        return checked.ok ? null : checked;
      } : undefined);
    if (!opened.ok) return NextResponse.json({ error: opened.error, code: opened.code, offer: opened.offer, reason: opened.reason, left: (opened as { left?: number }).left }, { status: opened.status });
    const refused = await keepNewestSession(opened.sessionId);
    if (refused) {
      await releaseCheckoutSession(dataClient, { clientSecret: opened.clientSecret, bindingToken: opened.bindingToken }, false, opened.sessionId);
      return refused;
    }

    return NextResponse.json({
      uiMode: session.params.ui_mode,
      clientSecret: opened.clientSecret,
      checkoutSessionId: opened.sessionId,
      expiresInSeconds: Math.max(0, opened.expiresAt - Math.floor(Date.now() / 1000)),
      paymentIntentId: null,
      bindingToken: opened.bindingToken,
      endedBumpOffers,
      ...checkoutAmounts(pricing, unitPrice),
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
